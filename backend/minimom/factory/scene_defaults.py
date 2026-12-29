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


def additional_models(factory, taken=()):
    """0009 adds four distinct shapes without replacing the original six IDs."""
    for code, kind, shape, name, width, depth in (
        ("TC", "lathe", "compact", "紧凑型数控车床", 2.85, 2.10),
        ("FLAT", "lathe", "flat", "平床身车床", 4.10, 1.50),
        ("GANTRY", "mill", "gantry", "龙门加工中心", 4.30, 4.00),
        ("DRILL", "drill", "drill", "立式钻床", 0.90, 1.40),
    ):
        key = "SYS-" + code
        # Enterprise-defined codes were unrestricted before this upgrade.
        index = 1
        while key in taken:
            index += 1
            key = f"SYS-{code}-{index}"
        yield dict(
            id=uuid4().hex,
            workshop_id=factory,
            code=key,
            name=name,
            kind=kind,
            shape=shape,
            width=width,
            depth=depth,
            builtin=True,
            active=True,
        )


def installation_models(factory, taken=()):
    """0020 adds new footprints without changing any existing shape, pose or model ID."""
    for code, kind, shape, name, width, depth in (
        ("HMC", "mill", "horizontal", "卧式加工中心", 3.80, 4.20),
        ("GENERIC", "mill", "generic", "通用设备占地示意", 2.4, 2.0),
        ("MANUAL", "manual", "manual", "人工作业区", 2.0, 1.5),
    ):
        key = f"SYS-{code}"
        n = 1
        while key in taken:
            n += 1
            key = f"SYS-{code}-{n}"
        yield dict(
            id=uuid4().hex,
            workshop_id=factory,
            code=key,
            name=name,
            kind=kind,
            shape=shape,
            width=width,
            depth=depth,
            builtin=True,
            active=True,
        )
