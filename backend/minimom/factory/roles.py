"""Fixed workshop templates. The session receives server grants, never caller supplied rights."""

from ..modules import GRANTS

FLOOR = {"stations.read", "tasks.read", "snapshots.read"}
ORDERS = {"orders.read", "orders.detail", "products.read"}
TECH = {
    "products.read",
    "versions.read",
    "engineering.read",
    "packages.read",
    "setups.read",
    "manifests.read",
}
STOCK = {"resources.read", "models.read"}
DOCS = {"documents.read", "documents.download"}
ISSUE = {"programs.issue", "programs.receive", "guard.review", "guard.report"}
PILOT = ISSUE | {"devices.configure"}
ROLES = {
    "owner": ("经营负责人", FLOOR | ORDERS | TECH | STOCK | {"audit.read"}),
    "reviewer": (
        "技术负责人",
        FLOOR
        | TECH
        | STOCK
        | DOCS
        | ISSUE
        | ORDERS
        | {"versions.review", "versions.publish", "changes.manage"},
    ),
    "technician": (
        "工艺员",
        FLOOR
        | TECH
        | STOCK
        | DOCS
        | ISSUE
        | {"products.edit", "drawings.receive", "resources.edit", "assets.edit"},
    ),
    "planner": (
        "计划员",
        FLOOR
        | ORDERS
        | TECH
        | STOCK
        | {"orders.plan", "deliveries.create", "drawings.receive", "changes.manage", "documents.read"},
    ),
    "lead": (
        "车间主管",
        FLOOR
        | ORDERS
        | TECH
        | STOCK
        | {"guard.review", "guard.report", "orders.plan", "layout.edit", "documents.read", "tasks.assign"},
    ),
    "operator": (
        "操作工",
        FLOOR | {"tasks.report", "resources.read", "documents.read", "guard.report", "programs.receive"},
    ),
    "quality": ("质检员", FLOOR | TECH | ORDERS | STOCK | DOCS | {"quality.decide", "guard.report"}),
    "metrology": ("计量员", STOCK | {"stations.read", "gauges.calibrate"}),
    "keeper": ("库管员", STOCK | {"stations.read", "assets.edit"}),
    "display": ("大屏专用", {"wallboard.read"}),
}
ADMIN = GRANTS.union(
    PILOT | {"people.manage", "workshop.edit", "audit.read"},
    *(rights for key, (_, rights) in ROLES.items() if key != "display"),
)


def grants_for(roles: list[str]) -> list[str]:
    if roles == ["admin"]:
        return sorted(ADMIN)
    return sorted(set().union(*(ROLES[role][1] for role in roles)))


def templates() -> list[dict]:
    return [{"id": role, "label": label, "grants": sorted(rights)} for role, (label, rights) in ROLES.items()]
