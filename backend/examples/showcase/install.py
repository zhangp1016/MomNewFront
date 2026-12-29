"""Build a *new* Xingqiao showcase copy from the corresponding local v0.99.68 seed.

Run from backend with python -m examples.showcase.install --help. SQLite only.
Never overwrite the source or import the sample into an unrelated factory.
"""

import argparse
import asyncio
import json
import sqlite3
from collections import Counter
from contextlib import closing
from pathlib import Path

from sqlalchemy import text

from minimom.db import Database
from minimom.factory.fields import ensure
from minimom.mdc.showcase import PROFILE
from minimom.release import GATES
from minimom.snapshot import snapshot, validate

from ..experience.promote import local_settings
from .baseline import archive_noise, preflight, receipt, refine
from .orders import Scenarios
from .parts import INCOMING, PARTS, SIGNOFF
from .routing import OPS


def profile():
    tools = {p.program(i): OPS[p.code][i - 1][-1] for p in (*PARTS, INCOMING, SIGNOFF) for i in (1, 2)}
    return {"profile": PROFILE, "tools": tools}


CHECKS = {
    **GATES,
    "missing plans": """select count(*) from sales_orders
        where reference is null or plan_start is null or plan_end is null or forecast is null
           or due<registered or plan_end<plan_start or plan_start<registered or forecast<registered""",
    "duplicate PO": """select count(*) from (select reference from sales_orders group by reference
            having count(*)>1)""",
    "double booking": """select count(*) from (select station_id from tasks
        where state in ('running','blocked') group by station_id having count(*)>1)""",
    "tool overlap": """select count(*) from (select u.asset_id from asset_usage u
        join assets a on a.id=u.asset_id join resource_specs s on s.id=a.resource_id
        where u.ended_at is null and s.kind!='material' group by u.asset_id having count(*)>1)""",
    "early dispatch": """select count(*) from production_records r join batches b on r.batch_id=b.id
        join order_lines l on l.id=b.line_id join sales_orders o on o.id=l.order_id
        where date(r.recorded_at,'unixepoch','+8 hours')<o.registered""",
    "timeline": """select count(*) from production_records where recorded_at>unixepoch()+1""",
    "incomplete revisions": """select count(*) from process_versions v join products p on p.id=v.product_id
        where substr(p.code,3,1)='7' and
         (not v.requires_sign or json_array_length(v.operations)<>3 or json_array_length(v.file_ids)<>9
          or json_array_length(v.inspection,'$.checks')<>3
          or (select count(distinct f.id) from json_each(v.file_ids) d join file_revisions f on f.id=d.value
              where f.product_id=p.id)<>9)""",
    "unapproved changes": """select count(*) from batches b join process_versions v on b.version_id=v.id
        join products p on p.id=v.product_id where p.code in ('P-708','B-705') and v.version<>'A.1'""",
    "unverified shortage": """select case when (select balance from assets where code='L-P-708-01')=14
        and (select quantity from batches where number='MO-1059-01')=20 then 0 else 1 end""",
    "negative raw stock": """select count(*) from assets where balance<0""",
    "double allocation": """select count(*) from (select station_id from assets a join resource_specs r
        on r.id=a.resource_id where r.kind='machine' and station_id is not null and a.active
        group by station_id having count(*)>1)""",
}
COUNTS = {
    "sales_orders": (64, 45),
    "products": (26, 20),
    "batches": (64, 45),
    "tasks": (182, 126),
    "delivery_notes": (16, 14),
    "manufacturing_manifests": (8, 8),
    "file_revisions": (316, 231),
    "resource_specs": (52, 37),
    "assets": (58, 44),
}


async def balance(db, large):
    counts = {}
    for key, sql in CHECKS.items():
        if await db.scalar(text(sql)) != 0:
            raise ValueError("Training audit: " + key)
    for table, pair in COUNTS.items():
        n = counts[table] = await db.scalar(text("select count(*) from " + table))
        if n != pair[0 if large else 1]:
            raise ValueError(f"Training audit: {table} ({n})")
    if (await db.execute(text("PRAGMA foreign_key_check"))).first():
        raise ValueError("Training audit: foreign keys")
    return counts


async def populate(path, large):
    """One guarded transaction. Refuse changes to the known source; skip a second pass."""
    ensure(path.is_file() and not path.is_symlink(), "missing_training_copy")
    database = Database(local_settings(path))
    try:
        ensure(await database.ready(), "wrong_training_database_version")
        async with database.transaction() as db:
            # Keep this small change set in the private connection's page cache.
            # In rollback-journal mode, spilling would lock out readers mid-import.
            await db.execute(text("PRAGMA cache_spill=OFF"))
            await db.execute(text("BEGIN IMMEDIATE"))
            if not await preflight(db, large):
                return {"status": "already installed"}
            scenario = Scenarios(db, large)
            await scenario.setup()
            await scenario.catalogue()
            await scenario.schedule()
            await refine(scenario)
            archived = await archive_noise(scenario)
            await receipt(scenario, archived)
            counts = await balance(db, large)
            return {
                "status": "installed",
                "revision": scenario.apply.space.revision,
                "counts": counts,
                "archived": archived,
                "checks": len(CHECKS),
            }
    finally:
        await database.close()


def verify(path, head):
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)) as copy:
        total = validate(copy, head)
        # Independent check of all net shipped quantities against the packing lists.
        shipped = Counter()
        for lots, changes in copy.execute("select allocations,adjustments from delivery_notes"):
            for item in json.loads(lots):
                shipped[item["batchId"]] += item["quantity"]
            for item in json.loads(changes or "[]"):
                shipped[item["batchId"]] -= item["quantity"]
        for key, n in copy.execute("select id,shipped from batches"):
            if shipped.pop(key, 0) != n:
                raise ValueError("Delivery note and physical lot disagree")
        if shipped:
            raise ValueError("Dangling delivery note")
        return total


async def build(source, output, large):
    source_db = Database(local_settings(source))
    try:
        await asyncio.to_thread(snapshot, source_db, output)
        result = await populate(output, large)
        result["filesChecked"] = await asyncio.to_thread(verify, output, source_db.head)
        return result
    finally:
        await source_db.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("seed", choices=("primary", "trial"))
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path, help="New private SQLite file (must not exist)")
    args = parser.parse_args()
    print(
        json.dumps(
            asyncio.run(build(args.source, args.output, args.seed == "primary")), ensure_ascii=False, indent=2
        )
    )
