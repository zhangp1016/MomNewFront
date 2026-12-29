"""Load four paired shop/panorama GLBs into a factory without creating or modifying equipment."""

import argparse
import asyncio
import hashlib
import json
from dataclasses import replace
from pathlib import Path

from sqlalchemy import select, text

from minimom.config import Settings
from minimom.db import Database
from minimom.factory.tables import FileRevision, Resource, ResourceModel, Workspace
from minimom.mdc.commission import Commission, local_admin

ROOT = Path(__file__).parent
MODELS = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))


def load_pair(model):
    pair = []
    for level in ("shop", "detail"):
        path = ROOT / "glb" / f"{model['code']}-{level}.glb"
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != model[level]:
            raise ValueError(f"GLB checksum mismatch: {path.name}")
        pair.append((path.name, data))
    return pair


async def install(database, factory="main", login="admin"):
    if not await database.ready():
        raise ValueError("Migrate the target database before installing appearances")
    pairs = await asyncio.to_thread(lambda: [load_pair(m) for m in MODELS])
    added = []
    async with database.transaction() as db:
        if db.get_bind().dialect.name == "sqlite":
            await db.execute(text("BEGIN IMMEDIATE"))
        space = await db.scalar(select(Workspace).where(Workspace.workshop_id == factory).with_for_update())
        if not space:
            raise ValueError("Unknown factory")
        actor, _ = await local_admin(db, factory, login)
        apply = Commission(db, replace(actor, name=f"{login} · 机床入库"), space, label="Procet 外观入库")
        for model, pair in zip(MODELS, pairs, strict=True):
            code = model["code"]
            spec = await db.scalar(
                select(Resource).where(Resource.workshop_id == factory, Resource.code == code)
            )
            if spec:
                # A deliberate later appearance change is never undone on a second import.
                originals = set(
                    await db.scalars(
                        select(FileRevision.sha256)
                        .join(ResourceModel, ResourceModel.file_id == FileRevision.id)
                        .where(ResourceModel.resource_id == spec.id, ResourceModel.purpose == "display")
                    )
                )
                if spec.kind == "machine" and {model["shop"], model["detail"]} <= originals:
                    continue
                raise ValueError(f"Existing resource with different source files: {code}")
            rid = await apply(
                "resource.save",
                code=code,
                name=model["name"],
                type="machine",
                stationType=model["type"],
                unit="台",
                specification=f"{model['model']} · Procet 参考外观，尺寸及加工能力以实机为准。",
            )
            (shop_name, shop), (detail_name, detail) = pair
            await apply(
                "appearance.upload",
                resourceId=rid,
                type=model["type"],
                name=model["model"],
                width=model["width"],
                depth=model["depth"],
                version="V1",
                fileName=shop_name,
                fileSize=len(shop),
                detailName=detail_name,
                content=shop + detail,
            )
            added.append(code)
    return added


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--factory", required=True)
    parser.add_argument("--admin", required=True)
    args = parser.parse_args()
    database = Database(Settings())
    try:
        added = await install(database, args.factory, args.admin)
        print(f"Added {len(added)} specs and {2 * len(added)} files. {', '.join(added)}")
    finally:
        await database.close()


if __name__ == "__main__":
    asyncio.run(main())
