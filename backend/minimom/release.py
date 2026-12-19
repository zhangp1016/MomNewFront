"""Read-only arithmetic gates shared by SQLite snapshots and the operational CLI."""

from sqlalchemy import text

# Keep these statements portable to PostgreSQL. A missing historical stock movement
# or delivery note alone is not a discrepancy in pre-ledger installations.
GATES = {
    "batch quantities": """
        SELECT count(*) FROM batches WHERE
            shipped<0 OR released<0 OR frozen<0 OR good<0 OR scrapped<0 OR diverted<0
            OR shipped > released OR released+frozen > good
            OR good+scrapped+diverted > quantity
    """,
    "task quantities": """
        SELECT count(*) FROM tasks t JOIN batches b ON b.id=t.batch_id
        WHERE t.workshop_id<>b.workshop_id OR b.withdrawn IS NOT NULL
            OR t.done<0 OR t.done>b.quantity
    """,
    "order allocation": """
        SELECT count(*) FROM (
            SELECT l.id FROM order_lines l JOIN batches b ON b.line_id=l.id
            WHERE b.withdrawn IS NULL GROUP BY l.id,l.quantity
            HAVING sum(CASE WHEN b.purpose IS NULL THEN b.quantity ELSE 0 END)>l.quantity
                OR sum(b.good)>l.quantity OR sum(b.shipped)>l.quantity
        ) AS violations
    """,
    "lot provenance": """
        SELECT count(*) FROM batches b LEFT JOIN batches p ON b.origin_id=p.id
        WHERE (b.purpose IS NULL AND b.origin_id IS NOT NULL)
           OR (b.purpose IS NOT NULL AND (b.purpose NOT IN ('replacement','rework')
               OR p.id IS NULL OR p.line_id<>b.line_id OR p.workshop_id<>b.workshop_id
               OR p.id=b.id OR p.withdrawn IS NOT NULL))
    """,
    "rework and replacement": """
        SELECT count(*) FROM (
            SELECT b.id FROM batches b LEFT JOIN batches c ON c.origin_id=b.id AND c.withdrawn IS NULL
            GROUP BY b.id,b.scrapped,b.diverted
            HAVING sum(CASE WHEN c.purpose='replacement' THEN c.quantity ELSE 0 END)>b.scrapped
                OR sum(CASE WHEN c.purpose='rework' THEN c.quantity ELSE 0 END)<>b.diverted
        ) AS violations
    """,
    "active orders": """
        SELECT count(*) FROM sales_orders o JOIN order_lines l ON o.id=l.order_id
        JOIN batches b ON b.line_id=l.id WHERE b.withdrawn IS NULL
          AND (o.cancel_reason IS NOT NULL OR l.workshop_id<>o.workshop_id OR b.workshop_id<>o.workshop_id)
    """,
    "net delivery": """
        SELECT count(*) FROM (
            SELECT b.id FROM batches b LEFT JOIN production_records r ON b.id=r.batch_id
            GROUP BY b.id,b.shipped
            HAVING sum(CASE WHEN r.action='ship' THEN r.quantity
                 WHEN r.action IN ('delivery.correct','delivery.return') THEN -r.quantity
                 ELSE 0 END)<>b.shipped
        ) AS violations
    """,
    "returns and stock": """
        SELECT count(*) FROM asset_usage WHERE returned<0 OR returned>quantity
    """,
    "stock balance": """
        SELECT count(*) FROM stock_moves m JOIN assets a ON m.asset_id=a.id
        WHERE m.balance<0 OR m.workshop_id<>a.workshop_id OR
          (m.balance<>a.balance AND m.revision=
            (SELECT max(z.revision) FROM stock_moves z WHERE z.asset_id=m.asset_id))
    """,
}


async def inspect_database(db):
    if not await db.ready():
        raise ValueError("Database schema not ready.")
    async with db.transaction() as session:
        if db.engine.dialect.name == "postgresql":
            await session.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY"))
        else:
            await session.execute(text("BEGIN"))
        results = {name: await session.scalar(text(sql)) for name, sql in GATES.items()}
        totals = {
            name: await session.scalar(text("SELECT count(*) FROM " + name))
            for name in (
                "products",
                "sales_orders",
                "batches",
                "tasks",
                "production_records",
                "delivery_notes",
                "file_revisions",
            )
        }
    return {"schema": db.head, "counts": totals, "violations": results, "ok": not any(results.values())}
