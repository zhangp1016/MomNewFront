import hashlib

import pytest
from test_factory import SHOP, me, workspace, write
from test_factory import site as site

from examples.procet.install import MODELS, install


async def test_paired_appearances_use_authorized_routes_and_preserve_subsequent_changes(site):
    app, admin = site
    database = app.state.database
    assert len(await install(database)) == 4
    await me(admin)  # Refresh the file scope after the out-of-band import.
    state = await workspace(admin)
    assert not state["stations"]
    specs = {s["code"]: s for s in state["resources"]}
    assert len(specs) == 4
    for model in MODELS:
        spec = specs[model["code"]]
        assert not spec["assets"] and len(spec["models"]) == 2
        for level in ("shop", "detail"):
            resp = await admin.get(f"{SHOP}/scene-models/{spec['appearanceId']}/{level}")
            assert resp.status_code == 200
            assert hashlib.sha256(resp.content).hexdigest() == model[level]
    spec = specs[MODELS[0]["code"]]
    await write(admin, "appearance.save", resourceId=spec["id"], modelId=None)
    before = await workspace(admin)
    assert await install(database) == []
    after = await workspace(admin)
    assert before["revision"] == after["revision"] and before["resources"] == after["resources"]


async def test_last_spec_conflict_rolls_back_entire_set(site):
    app, admin = site
    code = MODELS[-1]["code"]
    await write(admin, "resource.save", code=code, name="原规格", type="machine", unit="台")
    before = await workspace(admin)
    with pytest.raises(ValueError, match=code):
        await install(app.state.database)
    after = await workspace(admin)
    for key in ("revision", "resources", "sceneModels"):
        assert after[key] == before[key]
