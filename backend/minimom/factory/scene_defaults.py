"""Initial resource catalogue for schema 0006. Retain these defaults for migrations."""

from uuid import uuid4


def seed_models(factory):
    for code, kind, name, width, depth in (
        ("VMC", "mill", "立式加工中心", 3.55, 2.34),
        ("CNC", "lathe", "数控车床", 4.07, 2.08),
        ("QC", "qc", "检验工位", 3.0, 1.4),
        ("RACK", "rack", "物料货架", 1.85, 0.9),
        ("CART", "cart", "周转料车", 0.92, 1.1),
        ("BENCH", "bench", "工具工作台", 1.55, 0.85),
    ):
        yield dict(
            id=uuid4().hex,
            workshop_id=factory,
            code="SYS-" + code,
            name=name,
            kind=kind,
            width=width,
            depth=depth,
            builtin=True,
            active=True,
        )
