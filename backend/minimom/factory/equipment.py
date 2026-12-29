"""Shared rules for ledger, workstation and floor-plan installation commands."""

from sqlalchemy import select

from .context import Job
from .fields import StationKind, ensure
from .installation_types import catalog, equipment_id, find, matches, profile_id
from .tables import AppearanceChoice, Area, Asset, Resource, SceneModel, Station, Task, Version


async def set_station_type(job: Job, spec: Resource, kind: StationKind, key=None, *, adopt=False):
    """A spec can be used outside the editor's current area. Check all of its bindings."""
    from .appearances import choices

    # A pre-0020 client editing a name can only round-trip the compatibility family.
    if not key and spec.equipment_type_id:
        ensure(spec.station_kind == kind, "station_type_in_use")
        return
    types = await catalog(job)
    target = key or kind
    changed = equipment_id(spec) != target
    equipment = find(types["equipment"], target, active=changed or adopt)
    ensure(not kind or kind == equipment["family"], "invalid_station_type", 422)
    kind = equipment["family"]
    if spec.id and (changed or adopt):
        installed = await job.db.scalars(
            select(Station)
            .join(Asset, Asset.station_id == Station.id)
            .where(Asset.resource_id == spec.id, Asset.active)
        )
        for station in installed:
            ensure(
                station.kind == kind and matches(types, target, profile_id(station), active=False),
                "station_type_in_use",
            )
        selected = await choices(job.db, job.shop, spec.id)
        mids = {
            rows[0].model_id
            for (_, aid), rows in selected.items()
            if rows and rows[0].model_id and (aid or not adopt)
        }
        if mids:
            for model in await job.db.scalars(select(SceneModel).where(SceneModel.id.in_(mids))):
                ensure(model.kind == kind and shape_allowed(target, model), "station_type_appearance")
    spec.station_kind = kind
    if key:
        spec.equipment_type_id = key
    return equipment if key and (changed or adopt or not spec.id) else None


def shape_allowed(key, model):
    """A custom GLB is not classified by its geometry. Avoid known wrong built-in orientations."""
    if not (model.builtin or model.template_id) or key not in ("vmc", "hmc", "gantry"):
        return True
    expected = {"vmc": "mill", "hmc": "horizontal", "gantry": "gantry"}[key]
    return (model.shape or model.kind) in (expected, "generic")


def preset_id(models, equipment):
    model = next(
        (m for m in models.values() if m.builtin and m.active and (m.shape or m.kind) == equipment["shape"]),
        None,
    )
    ensure(model, "scene_unavailable")
    return model.id


async def recommended_model(job, spec, models):
    """Resolve an existing type mapping even if its preset is hidden from new selections.

    The prior occupant's geometry must never override a known machine orientation.
    """
    if not spec.equipment_type_id:
        return None
    types = await catalog(job)
    return preset_id(models, find(types["equipment"], spec.equipment_type_id, active=False))


async def type_appearance(job, spec, equipment, *, adopt=False):
    """Materialise a recommendation once. Future edits to the dictionary never change a saved model."""
    if not equipment:
        return
    from .appearances import choices
    from .layouts import catalogue

    history = (await choices(job.db, job.shop, spec.id))[spec.id, None]
    if history and not adopt:
        return
    if adopt:
        job.actor.for_right("models.read")
        ensure(job.actor.factory_wide, "factory_required", 403)
    models = await catalogue(job.db, job.shop)
    mid = preset_id(models, equipment)
    if models[mid].hidden and (not history or history[0].model_id != mid):
        ensure(not adopt, "preset_hidden")
        return
    if not history or history[0].model_id != mid:
        await job.put(
            AppearanceChoice(
                workshop_id=job.shop,
                resource_id=spec.id,
                model_id=mid,
                revision=job.revision,
                actor=job.actor.name,
            )
        )


async def check_installation(
    job: Job, spec: Resource, station: Station, confirm: StationKind | None, equipment_type=None
):
    # Older records with no reliable evidence need an explicit spec editor's choice.
    # A selected station or a fallback 3D model alone can never define the spec.
    if confirm or equipment_type:
        editor = job.actor.for_right("resources.edit")
        ensure(editor.can_view_asset(station.area_id, None), "area_denied", 403)
        ensure(not (confirm and equipment_type), "invalid_station_type", 422)
        if not spec.station_kind:
            equipment = await set_station_type(job, spec, confirm, equipment_type)
            await type_appearance(job, spec, equipment)
        else:
            ensure(not confirm or confirm == spec.station_kind, "station_type_mismatch")
            ensure(not equipment_type or equipment_type == equipment_id(spec), "station_type_mismatch")
    ensure(spec.station_kind, "station_type_required")
    profile = profile_id(station)
    ensure(matches(await catalog(job), equipment_id(spec), profile), "station_type_mismatch")
    if spec.station_kind != station.kind:
        # Multi-purpose bays retain their profile even if the next asset has a different geometry.
        station.profile_id = profile
        station.kind = spec.station_kind


async def check_retirement(job, station, *, protect_routes=True):
    pending = await job.db.scalar(
        select(Task.id).where(Task.station_id == station.id, Task.state != "completed")
    )
    occupied = await job.db.scalar(select(Asset.id).where(Asset.station_id == station.id, Asset.active))
    ensure(not pending and not occupied, "station_in_use")
    # Explicit station retirement preserves published routes as historical records.
    # A combined unload/retire or a change of purpose must not silently break a route.
    if not protect_routes:
        return
    routes = await job.db.scalars(
        select(Version.operations).where(Version.workshop_id == job.shop, Version.state != "archived")
    )
    ensure(
        not any(step.get("stationId") == station.id for route in routes for step in route),
        "station_route_in_use",
    )


def install_asset(asset: Asset, station: Station):
    if not asset.station_id and asset.location:
        asset.previous_storage = {"areaId": asset.area_id, "location": asset.location}
    asset.area_id = station.area_id
    asset.station_id = station.id
    asset.location = ""


def station_point(station: Station) -> str:
    return f"{station.code} · {station.name}"


async def position(job: Job, asset: Asset, machine: bool) -> str:
    area = (await job.db.get(Area, asset.area_id)).name if asset.area_id else "全厂共享"
    point = asset.location
    if asset.station_id:
        station = await job.get(Station, asset.station_id)
        if machine:
            point = station_point(station)
        else:
            area += f" · {station.code}"
    return f"{area} / {point}" + ("" if asset.active else "（停用）")


def transition(origin: str, destination: str) -> str:
    # StockMove.note is bounded. Keep both ends visible for very long names.
    def short(value):
        return value if len(value) <= 118 else value[:55] + "…" + value[-62:]

    return f"{short(origin)} → {short(destination)}"
