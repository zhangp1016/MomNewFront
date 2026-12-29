"""Plant-wide equipment dictionary. Only a station profile owns the allowed equipment IDs."""

from copy import deepcopy
from typing import Annotated, Literal
from uuid import uuid4

from pydantic import Field, StringConstraints
from sqlalchemy import select

from .context import Action
from .fields import Code, Id, ensure
from .numbering import PREFIX_PATTERN
from .tables import Asset, Factory, Resource, SceneModel, Station

# The compatibility family is retained for older clients, geometry and collection.
# Never infer a detailed type from the displayed model, a label, or a station code.
EQUIPMENT = (
    ("vmc", "立式加工中心", "加工中心", "mill", "mill"),
    ("hmc", "卧式加工中心", "加工中心", "mill", "horizontal"),
    ("gantry", "龙门加工中心", "加工中心", "mill", "gantry"),
    ("mill", "铣削与加工中心", "铣削设备", "mill", "generic"),
    ("lathe", "数控车床", "车削设备", "lathe", "lathe"),
    ("drill", "立式钻床", "钻削设备", "drill", "drill"),
    ("qc", "检验设备", "检验设备", "qc", "qc"),
)
PROFILES = (
    ("mill", "加工中心通用工位", "MC", "mill", ["mill", "vmc", "hmc", "gantry"]),
    ("vmc", "立式加工中心工位", "VMC", "mill", ["vmc"]),
    ("hmc", "卧式加工中心工位", "HMC", "mill", ["hmc"]),
    ("gantry", "龙门加工中心工位", "GMC", "mill", ["gantry"]),
    ("lathe", "车削工位", "TC", "lathe", ["lathe"]),
    ("drill", "钻削工位", "DR", "drill", ["drill"]),
    ("qc", "人工检验工位", "QC", "qc", ["qc"]),
    ("manual", "人工作业工位", "OP", "manual", []),
)
SHAPES = {
    "mill": "mill",
    "horizontal": "mill",
    "generic": "mill",
    "gantry": "mill",
    "lathe": "lathe",
    "compact": "lathe",
    "flat": "lathe",
    "drill": "drill",
    "qc": "qc",
}


def defaults():
    return {
        "equipment": [
            dict(id=key, name=name, group=group, family=family, shape=shape, active=True, builtin=True)
            for key, name, group, family, shape in EQUIPMENT
        ],
        "stations": [
            dict(
                id=key, name=name, prefix=prefix, family=family, accepts=list(ids), active=True, builtin=True
            )
            for key, name, prefix, family, ids in PROFILES
        ],
    }


async def catalog(job):
    factory = await job.db.get(Factory, job.shop)
    return factory.installation_types or defaults()


def find(rows, key, *, active=True):
    item = next((t for t in rows if t["id"] == key), None)
    ensure(item and (not active or item["active"]), "installation_type_unavailable")
    return item


def equipment_id(spec):
    return spec.equipment_type_id or spec.station_kind


def profile_id(station):
    return station.profile_id or station.kind


def matches(types, equipment, profile, *, active=True):
    machine = find(types["equipment"], equipment, active=active)
    slot = find(types["stations"], profile, active=active)
    return machine["id"] in slot["accepts"]


class TypeEdit(Action):
    right = "workshop.edit"
    id: Id | None = None
    name: Code
    active: bool = True

    async def prepare(self, job, section):
        ensure(job.actor.factory_wide and job.actor.area_id is None, "factory_required", 403)
        factory = await job.db.get(Factory, job.shop)
        types = deepcopy(factory.installation_types or defaults())
        rows = types[section]
        ensure(
            not any(r["id"] != self.id and r["name"].casefold() == self.name.casefold() for r in rows),
            "installation_type_duplicate",
        )
        if self.id:
            item = find(rows, self.id, active=False)
        else:
            ensure(len(rows) < 200, "installation_type_limit")
            item = {"id": uuid4().hex, "builtin": False}
            rows.append(item)
        item.update(name=self.name, active=self.active)
        return factory, types, item

    async def save(self, job, factory, types, item, label):
        # A changed allow-list must not grandfather a currently installed, incompatible pair.
        pairs = await job.db.execute(
            select(Resource, Station)
            .select_from(Asset)
            .join(Resource, Resource.id == Asset.resource_id)
            .join(Station, Station.id == Asset.station_id)
            .where(Asset.workshop_id == job.shop, Asset.active, Resource.kind == "machine", Station.active)
        )
        previous = factory.installation_types or defaults()
        for spec, station in pairs:
            eid, sid = equipment_id(spec), profile_id(station)
            if eid and matches(previous, eid, sid, active=False):
                ensure(matches(types, eid, sid, active=False), "installation_rule_in_use")
        factory.installation_types = types
        await job.put(factory)
        return item["id"], f"{label} · {self.name} · " + ("启用" if self.active else "停用")


class SaveEquipmentType(TypeEdit):
    kind: Literal["equipment.type"]
    group: Code
    shape: Id
    stationProfileIds: Annotated[list[Id], Field(max_length=200)] | None = None

    async def execute(self, job):
        factory, types, item = await self.prepare(job, "equipment")
        ensure(self.shape in SHAPES, "appearance_type")
        family = SHAPES[self.shape]
        if item.get("shape") != self.shape:
            # Existing type mappings are still valid. Do not offer a hidden
            # preset as the recommendation for another type.
            hidden = await job.db.scalar(
                select(SceneModel.id).where(
                    SceneModel.workshop_id == job.shop,
                    SceneModel.builtin,
                    SceneModel.hidden,
                    (SceneModel.shape == self.shape)
                    | (SceneModel.shape.is_(None) & (SceneModel.kind == self.shape)),
                )
            )
            ensure(not hidden, "preset_hidden")
        if self.id:
            # Changing a referenced structure would invalidate specifications and override models.
            if item["builtin"]:
                ensure(self.shape == item["shape"], "installation_structure")
            if item["family"] != family:
                used = await job.db.scalar(
                    select(Resource.id).where(
                        Resource.workshop_id == job.shop, Resource.equipment_type_id == self.id
                    )
                )
                ensure(
                    not used and not any(self.id in s["accepts"] for s in types["stations"]),
                    "installation_structure",
                )
        item.update(group=self.group, shape=self.shape, family=family)
        if self.stationProfileIds is not None:
            selected = set(self.stationProfileIds)
            ensure(len(selected) == len(self.stationProfileIds), "installation_rule_invalid")
            for key in selected:
                slot = find(types["stations"], key, active=False)
                ensure(slot["active"] or item["id"] in slot["accepts"], "installation_type_unavailable")
                ensure(
                    slot["family"] != "manual" and (slot["family"] == "qc") == (family == "qc"),
                    "installation_rule_invalid",
                )
            for slot in types["stations"]:
                if slot["id"] in selected and item["id"] not in slot["accepts"]:
                    slot["accepts"].append(item["id"])
                elif slot["id"] not in selected and item["id"] in slot["accepts"]:
                    slot["accepts"].remove(item["id"])
        return await self.save(job, factory, types, item, "设备类型")


class SaveStationProfile(TypeEdit):
    kind: Literal["station.profile"]
    prefix: Annotated[
        str, StringConstraints(strip_whitespace=True, pattern=PREFIX_PATTERN, max_length=12, to_upper=True)
    ]
    manual: bool = False
    accepts: Annotated[list[Id], Field(max_length=200)]

    async def execute(self, job):
        factory, types, item = await self.prepare(job, "stations")
        ensure(
            not any(r["id"] != item["id"] and r["prefix"] == self.prefix for r in types["stations"]),
            "station_prefix_duplicate",
        )
        ensure(len(set(self.accepts)) == len(self.accepts), "installation_rule_invalid")
        ensure(not self.manual or not self.accepts, "installation_rule_invalid")
        ensure(self.manual or self.accepts or self.id, "installation_rule_invalid")
        machines = [find(types["equipment"], key, active=False) for key in self.accepts]
        ensure(
            all(m["active"] or m["id"] in item.get("accepts", []) for m in machines),
            "installation_type_unavailable",
        )
        family = item.get("family") or ("manual" if self.manual else machines[0]["family"])
        ensure(
            (family == "manual") == self.manual
            and all((family == "qc") == (m["family"] == "qc") for m in machines),
            "installation_rule_invalid",
        )
        item.update(prefix=self.prefix, family=family, accepts=self.accepts)
        return await self.save(job, factory, types, item, "工位类型与安装规则")
