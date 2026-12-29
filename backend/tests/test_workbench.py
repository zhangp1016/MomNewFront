"""Cross-module regression cases for the signed-in workbench. No demo or existing database."""

import base64
import hashlib
import io
import json
import zipfile
from uuid import uuid4

from test_factory import BASE, SECRET, SHOP, STAFF, STATION, checked, http, me, workspace, write
from test_factory import site as _site

workbench = _site

PRODUCT = dict(name="轴套", code="P-01", material="铜", category="车削", drawingNo="DW-01", customer="甲厂")
ORDER = dict(customer="甲厂", number="SO-1", due="2031-05-10")


def encode(value):
    return base64.b64encode(value).decode()


def by_id(items, key):
    return next(row for row in items if row["id"] == key)


async def person(app, admin, client, roles, stations=None):
    await write(admin, "person.save", **{**STAFF, "stationIds": stations, "roles": roles})
    await checked(
        client.post(
            BASE + "/account/login", json=dict(workshop="main", login=STAFF["login"], password=SECRET)
        ),
        204,
    )
    return await me(client)


async def publish(admin, pid, drawing, ops, files=None):
    vid = await write(
        admin,
        "version.save",
        productId=pid,
        drawing=drawing,
        version=drawing + ".1",
        operations=ops,
        fileIds=files or [],
    )
    for action in ("submit", "approve", "publish"):
        await write(admin, "version.decide", id=vid, action=action)
    return vid


async def order_line(admin, product, quantity, **options):
    oid = await write(
        admin, "order.create", **ORDER, items=[dict(productId=product, quantity=quantity)], **options
    )
    return by_id((await workspace(admin))["orders"], oid)["items"][0]["id"]


async def test_private_drafts_schedule_and_returned_signatures(workbench):
    app, a = workbench
    sid = await write(a, "station.save", **STATION)
    pid = await write(a, "product.save", **PRODUCT, partNo="KT-44")
    draft = await write(a, "order.draft", customer="甲厂", items=[dict(productId=pid)])
    async with http(app) as planner:
        await person(app, a, planner, ["planner"])
        assert (await workspace(planner))["drafts"] == []
        assert await write(planner, "order.discard", id=draft, expected=404) == "not_found"
    assert (
        await write(
            a,
            "order.create",
            **ORDER,
            draftId=draft,
            items=[dict(productId=pid, quantity=15)],
            planStart="2031-05-02",
            planEnd="2031-05-01",
            expected=409,
        )
        == "invalid_plan"
    )
    assert len((await workspace(a))["drafts"]) == 1
    await order_line(
        a,
        pid,
        15,
        draftId=draft,
        reference="REF-1",
        planStart="2031-05-02",
        planEnd="2031-05-09",
        forecast="2031-05-12",
    )
    state = await workspace(a)
    assert state["drafts"] == [] and state["orders"][0]["reference"] == "REF-1"
    assert state["orders"][0]["schedule"]["forecast"] == "2031-05-12"
    assert state["orders"][0]["risks"][0]["code"] == "late"
    fields = dict(
        productId=pid,
        version="A1",
        drawing="A",
        operations=[dict(stationId=sid, name="车削")],
        requiresSign=True,
    )
    vid = await write(a, "version.save", **fields)
    await write(a, "version.decide", id=vid, action="submit")
    assert await write(a, "version.decide", id=vid, action="approve", expected=409) == "signature_required"
    await write(a, "version.decide", id=vid, action="sign", note="公差已核对")
    await write(a, "version.decide", id=vid, action="return", note="修改路线")
    assert await write(a, "version.decide", id=vid, action="submit", expected=409) == "invalid_state"
    await write(a, "version.save", id=vid, **fields)
    await write(a, "version.decide", id=vid, action="submit")
    assert await write(a, "version.decide", id=vid, action="approve", expected=409) == "signature_required"
    await write(a, "version.decide", id=vid, action="sign", note="重新会签")
    await write(a, "version.decide", id=vid, action="approve")
    await write(a, "version.decide", id=vid, action="publish")


async def test_drawings_deduplicate_per_identity_and_keep_original(workbench):
    _, a = workbench
    base = dict(
        customer="甲厂", drawingNo="DW-01", version="B", name="图纸.txt", content=encode(b"Drawing 1")
    )
    first = await write(a, "drawing.upload", **base)
    await me(a)
    assert (await workspace(a))["products"] == []
    assert (
        await write(a, "drawing.upload", **{**base, "name": "copy.txt"}, expected=409) == "drawing_duplicate"
    )
    second = await write(a, "drawing.upload", **{**base, "content": encode(b"Drawing 2")})
    await me(a)
    other = await write(a, "drawing.upload", **{**base, "customer": "乙厂"})
    await me(a)
    receipts = (await workspace(a))["receipts"]
    assert by_id(receipts, second)["state"] == "conflict"
    assert by_id(receipts, other)["state"] == "pending"
    pid = await write(a, "product.save", **PRODUCT)
    decide = dict(action="file", productId=pid, note="工艺复核")
    assert await write(a, "drawing.decide", id=other, **decide, expected=409) == "drawing_identity"
    await write(a, "drawing.decide", id=first, **decide)
    assert await write(a, "drawing.decide", id=second, **decide, expected=409) == "drawing_conflict"
    await write(a, "drawing.decide", id=second, **decide, version="C")
    await me(a)
    current = by_id((await workspace(a))["receipts"], second)
    assert current["file"]["version"] == "B" and current["events"][-1]["version"] == "C"
    assert (await a.get(SHOP + "/files/" + current["file"]["id"])).content == b"Drawing 2"
    assert (await a.get(SHOP + "/files/" + current["events"][-1]["fileId"])).content == b"Drawing 2"


async def test_docs_by_operation_and_granted_preview(workbench):
    app, a = workbench
    first = await write(a, "station.save", **STATION)
    last = await write(a, "station.save", **{**STATION, "code": "CNC-02", "x": 6})
    product = await write(a, "product.save", **PRODUCT)
    files = []
    for kind, name in [("drawing", "part.txt"), ("program", "rough.nc"), ("program", "finish.nc")]:
        files.append(
            await write(
                a,
                "file.upload",
                productId=product,
                type=kind,
                name=name,
                version="A",
                content=encode(name.encode()),
            )
        )
        await me(a)
    ops = [
        dict(name="粗铣", stationId=first, requiredTypes=["program", "drawing"]),
        dict(name="精铣", stationId=last, fileIds=[files[2]]),
    ]
    vid = await write(
        a,
        "version.save",
        productId=product,
        drawing="A",
        version="missing",
        fileIds=[files[0]],
        operations=ops,
    )
    assert await write(a, "version.decide", id=vid, action="submit", expected=409) == "missing_documents"
    ops[0]["fileIds"] = [files[1]]
    vid = await publish(a, product, "A", ops, [files[0]])
    line = await order_line(a, product, 4)
    await write(a, "batch.dispatch", lineId=line, versionId=vid, quantity=4, number="LOT-OP")
    async with http(app) as user:
        await person(app, a, user, ["operator"], [first])
        state = await workspace(user)
        assert "orders" not in state and len(state["tasks"]) == 1 and not state["tasks"][0]["files"]
        tid = state["tasks"][0]["id"]
        await write(user, "task.act", action="claim", id=tid)
        await me(user)
        task = (await workspace(user))["tasks"][0]
        assert task["operationCode"] == "OP10"
        assert {f["id"]: f["scope"] for f in task["files"]} == {files[0]: "common", files[1]: "operation"}
        await checked(user.get(SHOP + "/files/" + files[1] + "/preview/1"), 403)

        def preview(fid):
            return user.get(SHOP + "/files/" + fid + "/preview/1?taskId=" + tid)

        assert "part.txt" in str(await checked(preview(files[0])))
        await checked(preview(files[1]), 404)
        await checked(preview(files[2]), 404)
        await checked(user.get(SHOP + "/files/" + files[0]), 403)
        await write(user, "task.report", id=tid, quantity=4)
        await me(user)
        await checked(preview(files[0]), 404)
        assert not (await workspace(user))["tasks"][0]["files"]


async def test_multipage_preview_and_unsupported_originals(workbench):
    from PIL import Image

    _, admin = workbench
    product = await write(admin, "product.save", **PRODUCT)
    pdf = io.BytesIO()
    page = Image.new("RGB", (80, 40), "white")
    page.save(pdf, format="PDF", save_all=True, append_images=[page.copy()])
    for index, (name, content) in enumerate(
        [
            ("drawing.pdf", pdf.getvalue()),
            ("drawing.txt", ("甲" * 3200 + "乙").encode("gb18030")),
            ("other.step", b"binary"),
            ("broken.pdf", b"%PDF-not-a-document"),
        ]
    ):
        fid = await write(
            admin,
            "file.upload",
            productId=product,
            type="drawing",
            name=name,
            version="D" + str(index),
            content=encode(content),
        )
        await me(admin)
        url = SHOP + "/files/" + fid + "/preview/"
        if index < 2:
            result = await checked(admin.get(url + "2"))
            assert result["pages"] == 2
            if index == 0:
                image = Image.open(io.BytesIO(base64.b64decode(result["image"])))
                assert image.format == "JPEG" and image.width == 2 * image.height
            else:
                assert result["text"] == "乙"
            await checked(admin.get(url + "3"), 422)
        else:
            await checked(admin.get(url + "1"), 422)
        assert (await admin.get(SHOP + "/files/" + fid)).content == content


async def test_models_raw_and_bundle_grants_and_archive(workbench):
    app, a = workbench
    station = await write(a, "station.save", **STATION)
    models = []
    spec_ids = []
    for typ, code in [("machine", "VMC-10"), ("material", "AL"), ("toolAssembly", "T06"), ("fixture", "J01")]:
        extra = {"stationType": "mill"} if typ == "machine" else {}
        rid = await write(a, "resource.save", name=code, code=code, type=typ, unit="件", **extra)
        spec_ids.append(rid)
        meta = dict(
            resourceId=rid,
            purpose="engineering",
            name=code + ".step",
            target="通用",
            source="内部设计",
            unit="mm",
            license="公司内部",
            preferred=True,
            notes="基准靠左",
            version="1",
        )
        if typ == "machine":
            await write(
                a,
                "asset.save",
                resourceId=rid,
                code="EQ01",
                stationId=station,
                source="采购",
                location="车间",
            )
        models.append(await write(a, "model.upload", **meta, content=encode(code.encode())))
        await me(a)
    nonce = uuid4().hex
    raw = {
        "revision": (await workspace(a))["revision"],
        "nonce": nonce,
        "command": {**meta, "kind": "model.upload", "version": "2"},
    }
    blob = b"0" * (10 * 1024 * 1024 + 1)

    async def upload(content):
        return await a.post(
            SHOP + "/model-originals",
            content=content,
            headers={
                "Content-Type": "application/octet-stream",
                "X-MiniMOM-Model": encode(json.dumps(raw).encode()),
            },
        )

    response = await upload(blob)
    assert response.status_code == 200, response.text
    mid = response.json()["id"]
    await me(a)
    assert (await upload(blob)).json()["replay"]
    assert (await upload(b"another")).status_code == 409
    state = await workspace(a)
    fixture = by_id(state["resources"], spec_ids[-1])
    assert [m["id"] for m in fixture["models"] if m["preferred"]] == [mid]
    assert by_id(fixture["models"], mid)["size"] == len(blob)
    assert (await a.get(SHOP + "/resources?purpose=engineering")).status_code == 200
    url = SHOP + "/model-files?ids=" + ",".join([*models[:3], mid])
    r = await a.get(url)
    assert r.status_code == 200
    with zipfile.ZipFile(io.BytesIO(r.content)) as archive:
        catalog = json.loads(archive.read("manifest.json"))
        assert len(catalog["models"]) == 4
        for item in catalog["models"]:
            assert hashlib.sha256(archive.read(item["path"])).hexdigest() == item["sha256"]
    async with http(app) as planner:
        await person(app, a, planner, ["planner"])
        await checked(planner.get(url), 403)
    product = await write(a, "product.save", **PRODUCT)
    part = await write(
        a, "file.upload", productId=product, type="part", name="part.step", version="A", content="QUJD"
    )
    await me(a)
    other = await write(
        a, "file.upload", productId=product, type="program", name="finish.nc", version="A", content="QUJD"
    )
    await me(a)
    vid = await publish(
        a,
        product,
        "A",
        [dict(stationId=station, name="铣削"), dict(stationId=station, name="精加工", fileIds=[other])],
        [part],
    )
    op = by_id((await workspace(a))["versions"], vid)["operations"][0]["id"]
    await write(
        a,
        "setup.archive",
        versionId=vid,
        operationId=op,
        partFileId=part,
        modelId=models[0],
        stockModelId=models[1],
        fixtureModelIds=[mid],
        toolModelIds=[models[2]],
        datum="第一面",
    )
    stored = (await workspace(a))["manifests"][0]
    assert [file["id"] for file in stored["revisions"]] == [part]
    assert (
        stored["tools"][0]["assemblyVersionId"] == models[2]
        and stored["fixtures"][0]["modelVersionId"] == mid
    )
    assert (
        await a.get(
            SHOP + "/setup-revisions/" + stored["setupRevisionId"] + "/manifest",
            params={"purpose": "engineering", "target": "通用"},
        )
    ).status_code == 200
    # A setup is a version filter, never a source of download rights.
    client = await write(a, "model.client", code="SIM", name="仿真", access="query")
    for target in (mid, models[-1]):
        await write(a, "model.publish", id=target, clientIds=[client], confirmed=True)
    request = {"clientId": client, "query": {"manifestId": stored["id"]}}
    limited = await checked(a.post(SHOP + "/model-access/preview", json=request))
    assert [m["modelVersionId"] for m in limited["models"]] == [mid]
    await write(a, "model.revoke", id=mid)
    assert not (await checked(a.post(SHOP + "/model-access/preview", json=request)))["models"]
    await checked(a.get(url), 409)
    await checked(a.get(SHOP + "/files/" + by_id(fixture["models"], mid)["fileId"]), 409)
    assert (await workspace(a))["manifests"][0] == stored


async def test_consumables_exchange_hold_and_reinspection(workbench):
    _, a = workbench
    st = await write(a, "station.save", **STATION)
    product = await write(a, "product.save", **PRODUCT)
    inserts = await write(
        a, "resource.save", name="刀片", code="T", type="toolAssembly", unit="片", consumable=True
    )
    fixture = await write(a, "resource.save", name="夹具", code="F", type="fixture", unit="副")

    async def asset(code, rid, n=1):
        return await write(
            a, "asset.save", code=code, resourceId=rid, quantity=n, location="A1", source="自制"
        )

    stock = await asset("T01", inserts, 12)
    old = await asset("FX01", fixture)
    new = await asset("FX02", fixture)
    vid = await publish(
        a,
        product,
        "A",
        [
            dict(
                stationId=st,
                name="铣削",
                requirements=[dict(resourceId=inserts, perPiece=True, quantity=2), dict(resourceId=fixture)],
            )
        ],
    )
    line = await order_line(a, product, 4)
    b = await write(a, "batch.dispatch", lineId=line, versionId=vid, quantity=4, number="B")
    t = (await workspace(a))["tasks"][0]
    assert t["requirements"][0]["quantity"] == 8
    tid = t["id"]
    await write(a, "task.act", id=tid, action="claim")
    await write(a, "batch.technical", id=b, action="hold", note="新版核对")
    assert await write(a, "task.report", id=tid, quantity=4, expected=409) == "technical_hold"
    assert await write(a, "task.use", id=tid, assetId=stock, quantity=8, expected=409) == "technical_hold"
    await write(a, "batch.technical", id=b, action="release", note="沿用原版")
    await write(a, "task.use", id=tid, assetId=stock, quantity=4)
    await write(a, "task.use", id=tid, assetId=old, quantity=1)
    uses = (await workspace(a))["tasks"][0]["uses"]
    old_use = next(u for u in uses if u["assetCode"] == "FX01")
    await write(
        a, "task.return", id=tid, usageId=old_use["id"], replacementId=stock, note="错误规格", expected=409
    )
    await write(a, "task.return", id=tid, usageId=old_use["id"], replacementId=new, note="定位销偏差")
    active = next(u for u in (await workspace(a))["tasks"][0]["uses"] if u["assetCode"] == "FX02")
    await write(a, "task.return", id=tid, usageId=active["id"], note="归还")
    assert await write(a, "task.report", id=tid, quantity=4, expected=409) == "missing_resources"
    await write(a, "task.use", id=tid, assetId=new, quantity=1)
    await write(a, "task.report", id=tid, quantity=2)
    assert await write(a, "task.report", id=tid, quantity=1, expected=409) == "missing_resources"
    await write(a, "task.use", id=tid, assetId=stock, quantity=4)
    await write(a, "task.report", id=tid, quantity=2)
    await write(a, "batch.decide", id=b, action="pass", quantity=3)
    await write(a, "batch.decide", id=b, action="rework", quantity=1, note="孔径不足")
    await write(a, "task.act", id=tid, action="claim")
    await write(a, "task.use", id=tid, assetId=new, quantity=1)
    await write(a, "task.report", id=tid, quantity=1)
    await write(a, "batch.decide", id=b, action="pass", quantity=1)
    state = await workspace(a)
    check = state["tasks"][0]["records"][0]["detail"]
    assert check["rechecked"] == 1 and check["sources"][0]["reworkId"]
    assert by_id(state["resources"], inserts)["assets"][0]["balance"] == 4


async def test_delivery_split_by_drawing_and_future_batches(workbench):
    _, a = workbench
    st = await write(a, "station.save", **STATION)
    pid = await write(a, "product.save", **PRODUCT)
    line = await order_line(a, pid, 80)
    ops = [dict(stationId=st, name="机加")]

    async def version(drawing):
        fid = await write(
            a,
            "file.upload",
            type="drawing",
            productId=pid,
            version=drawing,
            name="part.txt",
            content=encode(drawing.encode()),
        )
        await me(a)
        result = await publish(a, pid, drawing, ops, [fid])
        await write(a, "drawing.effect", id=fid, note="客户已确认")
        return result

    async def lot(number, qty, vid):
        bid = await write(a, "batch.dispatch", versionId=vid, quantity=qty, number=number, lineId=line)
        t = next(t for t in (await workspace(a))["tasks"] if t["batchId"] == bid)
        await write(a, "task.act", id=t["id"], action="claim")
        await write(a, "task.report", id=t["id"], quantity=qty)
        for action in ["pass", "release"]:
            await write(a, "batch.decide", id=bid, action=action, quantity=qty)

    old = await version("B")
    await lot("B-01", 30, old)
    new = await version("C")
    assert (
        await write(a, "batch.dispatch", versionId=old, lineId=line, number="B-02", quantity=1, expected=409)
        == "drawing_outdated"
    )
    await lot("C-01", 12, new)
    await lot("C-02", 38, new)
    delivery = dict(drawing="C", number="D-001", lineId=line)
    assert (
        await write(a, "delivery.create", drawing="A", lineId=line, quantity=1, expected=409)
        == "delivery_drawing"
    )
    assert await write(a, "delivery.create", **delivery, quantity=51, expected=409) == "excess_delivery"
    note_id = await write(a, "delivery.create", **delivery, quantity=20)
    order = (await workspace(a))["orders"][0]
    doc = by_id(order["deliveries"], note_id)
    assert [(r["batchNo"], r["quantity"]) for r in doc["allocations"]] == [("C-01", 12), ("C-02", 8)]
    batches = order["items"][0]["batches"]
    assert {v: sum(b["available"] for b in batches if b["drawing"] == v) for v in ["B", "C"]} == {
        "B": 30,
        "C": 30,
    }
    assert await write(a, "delivery.create", **delivery, quantity=10, expected=409) == "duplicate_record"
    assert (await workspace(a))["orders"][0]["shipped"] == 20


async def test_route_draft_with_originals_is_atomic_scoped_and_replayable(workbench):
    app, a = workbench
    station = await write(a, "station.save", **STATION)
    product = await write(a, "product.save", **PRODUCT)
    step = dict(code="OP20", name="精车", stationId=station, requiredTypes=["program", "drawing", "process"])
    doc = dict(type="drawing", name="轴套.pdf", version="A", content=encode(b"training"))
    card = dict(
        type="process", name="工艺卡.docx", version="C", operation=0, content=encode(b"external card")
    )
    nc = dict(type="program", name="OP20.nc", version="P4", operation=0, content=encode(b"sample <text>"))
    draft = dict(productId=product, version="A.1", drawing="A", operations=[step], note="用户提供文件")
    original = await workspace(a)
    for uploads, expected, status in [
        ([doc, {**card, "operation": 1}], "invalid_operation", 422),
        ([doc, {**nc, "operation": None}], "program_scope", 409),
        ([doc, {**card, "name": "/bad"}], "invalid_name", 422),
        ([doc, {**card, "content": "***!"}], "invalid_file", 422),
    ]:
        assert await write(a, "version.upload", **draft, uploads=uploads, expected=status) == expected
        after = await workspace(a)
        assert after["revision"] == original["revision"] and not after["versions"]
        assert not by_id(after["products"], product)["files"]

    bad = {**draft, "operations": [step, {**step, "code": "op20"}]}
    assert await write(a, "version.upload", **bad, uploads=[doc], expected=422) == "duplicate_operation"
    nonce = uuid4().hex
    command = dict(**draft, uploads=[doc, card, nc], nonce=nonce, revision=(await workspace(a))["revision"])
    vid = await write(a, "version.upload", **command)
    await me(a)
    assert await write(a, "version.upload", **command) == vid
    state = await workspace(a)
    assert state["revision"] == command["revision"] + 1
    files = {f["kind"]: f for f in by_id(state["products"], product)["files"]}
    assert len(files) == 3
    version = by_id(state["versions"], vid)
    assert version["commonFileIds"] == [files["drawing"]["id"]]
    assert version["operations"][0]["code"] == "OP20"
    assert version["operations"][0]["fileIds"] == [files["process"]["id"], files["program"]["id"]]
    assert version["decisions"][-1]["note"] == draft["note"]
    endpoint = SHOP + "/files/" + files["program"]["id"] + "/preview/1"
    assert (await checked(a.get(endpoint)))["text"] == "sample <text>"
    await checked(a.get(endpoint + "?taskId=unrelated"), 404)
    async with http(app) as reader:
        # Planners can see file metadata but may not read NC text or configure routes.
        await person(app, a, reader, ["planner"])
        assert await write(reader, "version.upload", **draft, uploads=[doc], expected=403) == "access_denied"
        assert files["program"]["id"] in {
            f["id"] for f in by_id((await workspace(reader))["products"], product)["files"]
        }
        await checked(reader.get(endpoint), 403)
    assert (await a.get(SHOP + "/files/" + files["process"]["id"])).content == b"external card"
    for action in ("submit", "approve", "publish"):
        await write(a, "version.decide", id=vid, action=action)
    assert (
        await write(a, "version.upload", id=vid, **draft, uploads=[dict(card, version="D")], expected=409)
        == "version_locked"
    )
    assert len(by_id((await workspace(a))["products"], product)["files"]) == 3


async def test_drawing_change_requires_rechecking_nc_and_inspection_and_preserves_batch(workbench):
    _, a = workbench
    sid = await write(a, "station.save", **STATION)
    pid = await write(a, "product.save", **PRODUCT)
    files = []
    for kind, name, rev in [
        ("drawing", "part.txt", "A"),
        ("drawing", "part.txt", "B"),
        ("program", "original.nc", "3"),
        ("inspection", "check.pdf", "4"),
    ]:
        files.append(
            await write(
                a,
                "file.upload",
                productId=pid,
                type=kind,
                name=name,
                version=rev,
                content=encode((name + rev).encode()),
            )
        )
        await me(a)
    first, changed, program, check = files
    op = dict(code="OP10", name="车削", stationId=sid, fileIds=[program], requiredTypes=["program"])
    qc = dict(code="OP30", name="检验", stationId=sid, fileIds=[check], requiredTypes=["inspection"])
    before = await publish(a, pid, "A", [op, qc], [first])
    line = await order_line(a, pid, 6)
    await write(a, "batch.dispatch", lineId=line, versionId=before, quantity=2, number="LOT-A")
    draft = dict(productId=pid, version="B.1", drawing="B", operations=[op, qc])
    after = await write(a, "version.save", **draft, fileIds=[first])
    assert await write(a, "version.decide", id=after, action="submit", expected=409) == "drawing_mismatch"
    draft.update(fileIds=[changed], id=after)
    for target in (op, qc):
        await write(a, "version.save", **draft)
        assert (
            await write(a, "version.decide", id=after, action="submit", expected=409) == "reuse_confirmation"
        )
        target["reuseNote"] = "已核对，适用本次图版"
    await write(a, "version.save", **draft)
    for action in ("submit", "approve", "publish"):
        await write(a, "version.decide", id=after, action=action)
    await write(a, "drawing.effect", id=changed, note="客户确认新版")
    await write(a, "batch.dispatch", lineId=line, versionId=after, quantity=4, number="LOT-B")
    state = await workspace(a)
    lots = state["orders"][0]["items"][0]["batches"]
    assert {(b["versionId"], b["drawing"], b["quantity"]) for b in lots} == {
        (before, "A", 2),
        (after, "B", 4),
    }
    assert {b["packageId"] for b in lots} == {v["packageId"] for v in state["versions"]}
    assert by_id(state["versions"], before)["commonFileIds"] == [first]
    assert by_id(state["versions"], after)["commonFileIds"] == [changed]
    assert all(step["reuseNote"] for step in by_id(state["versions"], after)["operations"])
