"""Construct a self-contained workshop using the same commands as the browser."""

import base64
from contextlib import AsyncExitStack
from datetime import date, timedelta
from uuid import uuid4

import httpx

from minimom.config import API

from .parts import PRODUCTS

SHOP = API + "/workshops/main"
STATIONS = (
    ("TC-01", "精密数控车床", "lathe", -5, 3, 20, "lathe"),
    ("TC-02", "短床身数控车床", "lathe", -5, -4, 20, "compact"),
    ("QC-01", "车削终检台", "qc", 5, -4, -10, None),
    ("VMC-01", "立式加工中心 850", "mill", -6, 4, 20, "mill"),
    ("VMC-02", "立式加工中心 1060", "mill", -6, -4, 20, "mill"),
    ("VMC-03", "钻铣加工中心", "mill", 6, 4, -20, "mill"),
    ("QC-02", "铣削终检台", "qc", 6, -4, -12, None),
)
STAFF = (
    ("plan", "赵芸", "planner", None),
    ("tech", "林工", "technician", None),
    ("turn", "周师傅", "operator", "TC-"),
    ("mill", "王师傅", "operator", "VMC-"),
    ("qa", "陈检", "quality", None),
)
GAUGES = {
    "外径千分尺": "MIC",
    "数显卡尺": "CAL",
    "深度千分尺": "DEP",
    "内径量表": "BOR",
    "三坐标测量机": "CMM",
    "粗糙度仪": "RA",
}


def find(rows, identity):
    return next(row for row in rows if row["id"] == identity)


class Factory(AsyncExitStack):
    def __init__(self, app, profiles, files):
        super().__init__()
        self.app = app
        self.profiles = profiles
        self.files = files
        self.clients = {}
        self.stations = {}
        self.persons = {}
        self.equipment = {}
        self.gauges = {}
        self.materials = {}
        self.stock = {}
        self.products = {}
        self.versions = {}
        self.docs = {}
        self.areas = []
        self.orders = {}
        self.parts = {p.code: p for p in PRODUCTS}

    def day(self, offset):
        return (self.today + timedelta(days=offset)).isoformat()

    async def signin(self, actor, **setup):
        origin = self.app.state.settings.public_origin
        client = httpx.AsyncClient(
            transport=httpx.ASGITransport(app=self.app),
            base_url=origin,
            headers={"Origin": origin},
            trust_env=False,
        )
        self.clients[actor] = await self.enter_async_context(client)
        endpoint = "/account/setup" if setup else "/account/login"
        r = await client.post(
            API + endpoint,
            json={"workshop": "main", "login": actor, "password": self.profiles[actor], **setup},
        )
        if r.status_code != 204:
            raise ValueError(f"{actor} sign in failed with {r.status_code}")
        return await self.identify(actor)

    async def identify(self, actor):
        client = self.clients[actor]
        client.headers.pop("X-MiniMOM-Scope", None)
        response = await client.get(API + "/me")
        response.raise_for_status()
        me = response.json()
        client.headers["X-MiniMOM-Scope"] = me["scopeRevision"]
        return me

    async def read(self, endpoint="/workspace"):
        await self.identify("admin")
        r = await self.clients["admin"].get(SHOP + endpoint)
        r.raise_for_status()
        return r.json()

    async def write(self, actor, kind, **params):
        client = self.clients[actor]
        await self.identify(actor)
        head = await client.get(SHOP + "/revision")
        head.raise_for_status()
        data = {
            "revision": head.json()["revision"],
            "nonce": uuid4().hex,
            "command": {"kind": kind, **params},
        }
        route = "/uploads" if kind.endswith(".upload") else "/commands"
        r = await client.post(SHOP + route, json=data)
        if r.status_code != 200:
            message = r.json().get("error", {}).get("code", "error")
            raise ValueError(
                f"{actor} {kind} {params.get('code', params.get('action', ''))}: {r.status_code} {message}"
            )
        return r.json()["id"]

    async def directory(self):
        me = await self.signin(
            "admin", manager="体验管理员", factoryName="星桥精密 · 体验工厂", name="精密车削车间"
        )
        self.today = date.fromisoformat(me["workshop"]["businessDate"])
        # The offline installer derives every promised date from this first day.
        # Use the same day for registration and scope reads across midnight.
        # Only this in-process fixture app is affected, never the exported site.
        self.callback(setattr, self.app.state, "sample_date", self.app.state.sample_date)
        self.app.state.sample_date = self.today.isoformat()
        first = (await self.read())["areas"][0]["id"]
        second = await self.write("admin", "area.save", code="A02", name="数控铣削车间")
        self.areas = [first, second]
        self.area_at = {}
        for i, (code, name, kind, x, z, angle, _) in enumerate(STATIONS):
            area = self.area_at[code] = first if i < 3 else second
            self.stations[code] = await self.write(
                "admin", "station.save", areaId=area, code=code, name=name, type=kind, x=x, z=z, angle=angle
            )
        for i, (login, name, role, prefix) in enumerate(STAFF, 1):
            access = {}
            if prefix:
                ids = [v for k, v in self.stations.items() if k.startswith(prefix)]
                area = self.area_at[prefix + "01"]
                access = {"assignments": [dict(areaId=area, roles=[role], stationIds=ids)]}
            else:
                access = dict(roles=[role], stationIds=None)
            self.persons[login] = await self.write(
                "admin",
                "person.save",
                code=f"XQ-{i:03}",
                name=name,
                login=login,
                password=self.profiles[login],
                **access,
            )
            await self.signin(login)
        for code, station in self.stations.items():
            actor = "turn" if code.startswith("TC") else "mill" if code.startswith("VMC") else "qa"
            await self.write("admin", "station.assign", id=station, personId=self.persons[actor])

    async def resource(self, code, name, kind, unit, spec="", station_type=None):
        return await self.write(
            "tech",
            "resource.save",
            type=kind,
            code=code,
            name=name,
            specification=spec,
            unit=unit,
            **({"stationType": station_type} if station_type else {}),
        )

    async def raw_stock(self, parts):
        for p in parts:
            rid = await self.resource(
                "RM-" + p.code, p.title + "毛坯", "material", "件", p.material + " · " + p.stock
            )
            self.materials[p.code] = rid
            self.stock[p.code] = await self.write(
                "tech",
                "asset.save",
                resourceId=rid,
                code="L-" + p.code + "-01",
                areaId=self.area_at[p.stations[0]],
                quantity=240,
                location="毛坯架 " + p.code,
                source="星桥备料",
            )

    async def assets(self):
        state = await self.read()
        models = {v["shape"]: v["id"] for v in state["sceneModels"] if v["builtin"]}
        for code, name, station_type, _, _, _, shape in STATIONS:
            if not shape:
                continue
            rid = await self.resource(
                "MC-" + code, name, "machine", "台", "教学工位 · 未接入物理机床", station_type
            )
            await self.write("tech", "appearance.save", resourceId=rid, modelId=models[shape])
            self.equipment[code] = await self.write(
                "tech",
                "asset.save",
                resourceId=rid,
                code="EQ-" + code,
                areaId=self.area_at[code],
                stationId=self.stations[code],
                source="模拟采购",
                location=code,
            )
        await self.raw_stock(PRODUCTS)
        for name, code in GAUGES.items():
            rid = await self.resource("QC-" + code, name, "gauge", "件")
            for idx, area in enumerate(self.areas, 1):
                aid = await self.write(
                    "tech",
                    "asset.save",
                    resourceId=rid,
                    code=f"G-{code}-{idx}",
                    areaId=area,
                    location=f"QC-0{idx} 量具柜",
                    source="模拟采购",
                )
                self.gauges[f"QC-0{idx}", name] = aid
                await self.write(
                    "admin",
                    "gauge.calibrate",
                    id=aid,
                    validUntil=self.day(180 + idx),
                    certificate=f"教学证书-{code}-{idx}",
                )
        for pos, kind, code, name in [
            (0, "fixture", "FC-01", "精车软爪"),
            (0, "toolAssembly", "TA-01", "外圆精车刀 T02"),
            (1, "fixture", "FC-02", "法兰定位芯轴"),
            (1, "fixture", "FC-03", "精密平口钳"),
            (1, "toolAssembly", "TA-02", "面铣刀 Ø50"),
            (1, "toolAssembly", "TA-03", "麻花钻 Ø9"),
        ]:
            rid = await self.resource(code, name, kind, "套")
            await self.write(
                "tech",
                "asset.save",
                areaId=self.areas[pos],
                resourceId=rid,
                code=code + "-01",
                source="工具室",
                location="工装柜 " + code,
            )

    async def catalogue(self):
        categories = {row["name"]: row["id"] for row in (await self.read())["productCategories"]}
        for name, parent in [("安装板", "板类零件"), ("压板", "板类零件"), ("导向块", "支架与座体")]:
            categories[name] = await self.write(
                "tech", "category.save", name=name, parentId=categories[parent]
            )
        await self.add_products(PRODUCTS, categories)

    async def add_products(self, parts, categories):
        assignment = {"Z": "阶梯轴", "T": "轴套", "F": "法兰", "B": "安装板", "D": "导向块", "K": "压板"}
        for p in parts:
            kind = "车铣协同" if p.pcd else "车削" if p.profile else "铣削"
            self.products[p.code] = await self.write(
                "tech",
                "product.save",
                code=p.code,
                name=p.title,
                partNo=p.ref,
                customer=p.customer,
                material=p.material,
                categoryId=categories["传动轴" if p.code == "Z-102" else assignment[p.family]],
                drawingNo=p.ref,
                tags=[kind, p.category, "教学件"],
            )

    async def edition(self, p, *, retained=None, inspection=None, tooling=None, requires_sign=False):
        pid = self.products[p.code]
        docs = self.docs[p.key] = dict(retained or {})
        for key, (kind, name, data) in self.files[p.key].items():
            rev = p.drawing if kind in {"drawing", "part", "image"} else p.version
            if key == "drawing":
                rid = await self.write(
                    "plan",
                    "drawing.upload",
                    customer=p.customer,
                    drawingNo=p.ref,
                    name=name,
                    version=rev,
                    note="客户来图，按图号核对",
                    content=base64.b64encode(data).decode("ascii"),
                )
                await self.write(
                    "tech",
                    "drawing.decide",
                    id=rid,
                    action="file",
                    productId=pid,
                    note="已核对委托单位、图号及图版",
                )
                docs[key] = find((await self.read())["receipts"], rid)["file"]["id"]
                continue
            docs[key] = await self.write(
                "tech",
                "file.upload",
                productId=pid,
                type=kind,
                version=rev,
                name=name,
                content=base64.b64encode(data).decode("ascii"),
            )
        if not retained:
            await self.write(
                "admin",
                "drawing.effect",
                id=docs["drawing"],
                note="按新图号生效，旧批次保留记录" if p.drawing == "B" else "已核对图号、材料及图版",
            )
        ops = []
        for index, (name, code) in enumerate(zip(p.names, p.stations, strict=True), 1):
            req = [] if index != 1 else [dict(resourceId=self.materials[p.code], quantity=1, perPiece=True)]
            for resource_id in (tooling or {}).get(index, ()):
                req.append(dict(resourceId=resource_id, quantity=1))
            local = [docs["quality"]] if index == 3 else [docs[f"step{index}"], docs[f"nc{index}"]]
            needed = ["drawing", "route"] + (["inspection"] if index == 3 else ["process", "program"])
            ops.append(
                dict(
                    name=name,
                    stationId=self.stations[code],
                    requirements=req,
                    fileIds=local,
                    requiredTypes=needed,
                )
            )
        version = self.versions[p.key] = await self.write(
            "tech",
            "version.save",
            productId=pid,
            drawing=p.drawing,
            version=p.version,
            operations=ops,
            requiresSign=requires_sign,
            **({"inspection": inspection} if inspection else {}),
            fileIds=[docs[k] for k in ("drawing", "image", "model", "route")],
        )
        if p.state != "draft":
            await self.write("tech", "version.decide", id=version, action="submit")
        if p.state == "published":
            if requires_sign:
                await self.write("qa", "version.decide", id=version, action="sign", note="检验项目与图样一致")
            for command in ("approve", "publish"):
                await self.write("admin", "version.decide", id=version, action=command)
