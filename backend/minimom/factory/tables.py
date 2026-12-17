"""V1 workshop_id is the durable factory namespace. Area IDs identify the actual workshops."""

from sqlalchemy import JSON, BigInteger, CheckConstraint, ForeignKey, LargeBinary, String, UniqueConstraint
from sqlalchemy.orm import Mapped, deferred, mapped_column

from ..db import Base
from ..identity.tables import key, now


class Workspace(Base):
    __tablename__ = "workspaces"

    workshop_id: Mapped[str] = mapped_column(ForeignKey("workshops.id"), primary_key=True)
    revision: Mapped[int] = mapped_column(BigInteger, default=0)


class Factory(Base):
    __tablename__ = "factories"
    __table_args__ = (CheckConstraint("handoff_mode IN ('simple', 'strict')", name="factory_handoff_mode"),)
    id: Mapped[str] = mapped_column(ForeignKey("workshops.id"), primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    handoff_mode: Mapped[str] = mapped_column(String(12), default="simple")


class Area(Base):
    __tablename__ = "workshop_areas"
    __table_args__ = (
        UniqueConstraint("factory_id", "code"),
        UniqueConstraint("factory_id", "name"),
    )
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=key)
    factory_id: Mapped[str] = mapped_column(ForeignKey("factories.id"))
    code: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(24))
    active: Mapped[bool] = mapped_column(default=True)


class Owned:
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=key)
    workshop_id: Mapped[str] = mapped_column(ForeignKey("workshops.id"), index=True)


class Account(Owned, Base):
    __tablename__ = "accounts"
    __table_args__ = (
        UniqueConstraint("workshop_id", "code"),
        UniqueConstraint("workshop_id", "login"),
    )
    membership_id: Mapped[str] = mapped_column(ForeignKey("memberships.id"), unique=True)
    code: Mapped[str] = mapped_column(String(40))
    login: Mapped[str] = mapped_column(String(64))
    password_hash: Mapped[str] = mapped_column(String(256))
    roles: Mapped[list[str]] = mapped_column(JSON)
    failures: Mapped[int] = mapped_column(default=0)
    retry_at: Mapped[int] = mapped_column(BigInteger, default=0)
    last_area_id: Mapped[str | None] = mapped_column(ForeignKey("workshop_areas.id"))


class AreaGrant(Base):
    """A role set and its station range form one inseparable grant in one workshop."""

    __tablename__ = "area_grants"
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"), primary_key=True)
    area_id: Mapped[str] = mapped_column(ForeignKey("workshop_areas.id"), primary_key=True)
    roles: Mapped[list[str]] = mapped_column(JSON)
    station_ids: Mapped[list[str] | None] = mapped_column(JSON(none_as_null=True))


class Change(Owned, Base):
    """Committed receipt doubles as a durable idempotency record. No request body."""

    __tablename__ = "business_changes"
    __table_args__ = (
        UniqueConstraint("workshop_id", "revision"),
        UniqueConstraint("workshop_id", "actor_id", "nonce"),
    )

    revision: Mapped[int] = mapped_column(BigInteger)
    nonce: Mapped[str] = mapped_column(String(36))
    fingerprint: Mapped[str] = mapped_column(String(64))
    actor_id: Mapped[str] = mapped_column(ForeignKey("people.id"))
    actor_name: Mapped[str] = mapped_column(String(120))
    action: Mapped[str] = mapped_column(String(48))
    entity_id: Mapped[str] = mapped_column(String(96))
    description: Mapped[str] = mapped_column(String(400))
    recorded_at: Mapped[int] = mapped_column(BigInteger, default=now)
    request_id: Mapped[str] = mapped_column(String(64))


class Station(Owned, Base):
    __tablename__ = "stations"
    __table_args__ = (UniqueConstraint("workshop_id", "code"),)

    area_id: Mapped[str | None] = mapped_column(ForeignKey("workshop_areas.id"), index=True)
    code: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(24))
    owner_id: Mapped[str | None] = mapped_column(ForeignKey("people.id"))
    x: Mapped[float]
    z: Mapped[float]
    angle: Mapped[int]
    active: Mapped[bool] = mapped_column(default=True)


class Product(Owned, Base):
    __tablename__ = "products"
    __table_args__ = (UniqueConstraint("workshop_id", "code"),)
    code: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(120))
    category: Mapped[str] = mapped_column(String(120))
    material: Mapped[str] = mapped_column(String(120))
    drawing_no: Mapped[str] = mapped_column(String(120))
    part_no: Mapped[str | None] = mapped_column(String(120))
    derived_from: Mapped[str | None] = mapped_column(String(32))
    current_drawing: Mapped[str | None] = mapped_column(String(40))
    customer: Mapped[str] = mapped_column(String(120))
    active: Mapped[bool] = mapped_column(default=True)


class FileRevision(Owned, Base):
    """Immutable original. Payload excluded from normal projections and covered by DB backup."""

    __tablename__ = "file_revisions"
    __table_args__ = (UniqueConstraint("product_id", "kind", "name", "version"),)
    product_id: Mapped[str | None] = mapped_column(ForeignKey("products.id"))
    area_id: Mapped[str | None] = mapped_column(ForeignKey("workshop_areas.id"))
    kind: Mapped[str] = mapped_column(String(24))
    version: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(180))
    size: Mapped[int]
    sha256: Mapped[str] = mapped_column(String(64))
    content: Mapped[bytes] = deferred(mapped_column(LargeBinary, nullable=False))
    created_by: Mapped[str] = mapped_column(ForeignKey("people.id"))
    created_at: Mapped[int] = mapped_column(BigInteger, default=now)


class Resource(Owned, Base):
    __tablename__ = "resource_specs"
    __table_args__ = (UniqueConstraint("workshop_id", "code"),)
    code: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(24))
    unit: Mapped[str] = mapped_column(String(16))
    specification: Mapped[str] = mapped_column(String(240))
    consumable: Mapped[bool] = mapped_column(default=False, server_default="0")
    active: Mapped[bool] = mapped_column(default=True)


class Asset(Owned, Base):
    __tablename__ = "assets"
    __table_args__ = (
        UniqueConstraint("workshop_id", "code"),
        CheckConstraint("balance >= 0", name="asset_balance"),
    )
    code: Mapped[str] = mapped_column(String(40))
    resource_id: Mapped[str] = mapped_column(ForeignKey("resource_specs.id"))
    station_id: Mapped[str | None] = mapped_column(ForeignKey("stations.id"))
    area_id: Mapped[str | None] = mapped_column(ForeignKey("workshop_areas.id"))
    source: Mapped[str] = mapped_column(String(120))
    location: Mapped[str] = mapped_column(String(120))
    balance: Mapped[int]
    active: Mapped[bool] = mapped_column(default=True)
    valid_until: Mapped[str | None] = mapped_column(String(10))


class Calibration(Owned, Base):
    __tablename__ = "calibrations"
    asset_id: Mapped[str] = mapped_column(ForeignKey("assets.id"))
    certificate: Mapped[str] = mapped_column(String(120))
    valid_until: Mapped[str] = mapped_column(String(10))
    inspector: Mapped[str] = mapped_column(ForeignKey("people.id"))
    recorded_at: Mapped[int] = mapped_column(BigInteger, default=now)


class ResourceModel(Owned, Base):
    __tablename__ = "resource_models"
    __table_args__ = (UniqueConstraint("resource_id", "version", "purpose", "target"),)
    resource_id: Mapped[str] = mapped_column(ForeignKey("resource_specs.id"))
    file_id: Mapped[str] = mapped_column(ForeignKey("file_revisions.id"))
    version: Mapped[str] = mapped_column(String(40))
    purpose: Mapped[str] = mapped_column(String(24))
    target: Mapped[str] = mapped_column(String(120))
    unit: Mapped[str] = mapped_column(String(8))
    source: Mapped[str] = mapped_column(String(120))
    license: Mapped[str] = mapped_column(String(120))
    validation: Mapped[str] = mapped_column(String(24), default="unverified")
    preferred: Mapped[bool] = mapped_column(default=False, server_default="0")
    notes: Mapped[str | None] = mapped_column(String(240))


class SceneModel(Owned, Base):
    """Reusable visual assets in the resource library, independent of physical inventory."""

    __tablename__ = "scene_models"
    __table_args__ = (UniqueConstraint("workshop_id", "code"),)
    code: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(24))
    width: Mapped[float]
    depth: Mapped[float]
    builtin: Mapped[bool] = mapped_column(default=False)
    active: Mapped[bool] = mapped_column(default=True)
    source_id: Mapped[str | None] = mapped_column(ForeignKey("resource_models.id"))


class LayoutRevision(Owned, Base):
    """Immutable per-area floor plan. Station coordinates remain live on the station."""

    __tablename__ = "layout_revisions"
    __table_args__ = (UniqueConstraint("area_id", "revision"),)
    area_id: Mapped[str] = mapped_column(ForeignKey("workshop_areas.id"))
    revision: Mapped[int] = mapped_column(BigInteger)
    recorded_at: Mapped[int] = mapped_column(BigInteger, default=now)
    actor: Mapped[str] = mapped_column(String(120))
    plan: Mapped[dict] = mapped_column(JSON)


class Version(Owned, Base):
    """Published routes retain exact revision IDs and immutable operation sequences."""

    __tablename__ = "process_versions"
    __table_args__ = (UniqueConstraint("product_id", "version"),)
    product_id: Mapped[str] = mapped_column(ForeignKey("products.id"))
    version: Mapped[str] = mapped_column(String(40))
    state: Mapped[str] = mapped_column(String(24), default="draft")
    drawing: Mapped[str] = mapped_column(String(120))
    requires_sign: Mapped[bool] = mapped_column(default=False, server_default="0")
    operations: Mapped[list[dict]] = mapped_column(JSON)
    file_ids: Mapped[list[str]] = mapped_column(JSON)
    decisions: Mapped[list[dict]] = mapped_column(JSON)
    author_id: Mapped[str] = mapped_column(ForeignKey("people.id"))
    package_id: Mapped[str | None] = mapped_column(String(32), unique=True)
    published_at: Mapped[int | None] = mapped_column(BigInteger)


class Manifest(Owned, Base):
    __tablename__ = "manufacturing_manifests"
    version_id: Mapped[str] = mapped_column(ForeignKey("process_versions.id"))
    setup_id: Mapped[str] = mapped_column(String(32))
    payload: Mapped[dict] = mapped_column(JSON)


class Customer(Owned, Base):
    __tablename__ = "customers"
    __table_args__ = (UniqueConstraint("workshop_id", "name"),)
    name: Mapped[str] = mapped_column(String(120))


class Order(Owned, Base):
    __tablename__ = "sales_orders"
    __table_args__ = (UniqueConstraint("workshop_id", "number"),)
    number: Mapped[str] = mapped_column(String(40))
    customer_id: Mapped[str] = mapped_column(ForeignKey("customers.id"))
    due: Mapped[str] = mapped_column(String(10))
    reference: Mapped[str | None] = mapped_column(String(120))
    plan_start: Mapped[str | None] = mapped_column(String(10))
    plan_end: Mapped[str | None] = mapped_column(String(10))
    forecast: Mapped[str | None] = mapped_column(String(10))
    planner: Mapped[str | None] = mapped_column(String(120))
    registered: Mapped[str] = mapped_column(String(10))
    note: Mapped[str] = mapped_column(String(240))
    delivered: Mapped[str | None] = mapped_column(String(10))


class Line(Owned, Base):
    __tablename__ = "order_lines"
    __table_args__ = (CheckConstraint("quantity > 0", name="line_positive"),)
    order_id: Mapped[str] = mapped_column(ForeignKey("sales_orders.id"), index=True)
    product_id: Mapped[str] = mapped_column(ForeignKey("products.id"))
    product_name: Mapped[str] = mapped_column(String(120))
    quantity: Mapped[int]
    position: Mapped[int]


class Batch(Owned, Base):
    __tablename__ = "batches"
    __table_args__ = (
        UniqueConstraint("workshop_id", "number"),
        CheckConstraint("quantity > 0", name="batch_positive"),
    )
    number: Mapped[str] = mapped_column(String(40))
    line_id: Mapped[str] = mapped_column(ForeignKey("order_lines.id"), index=True)
    version_id: Mapped[str] = mapped_column(ForeignKey("process_versions.id"))
    quantity: Mapped[int]
    good: Mapped[int] = mapped_column(default=0)
    frozen: Mapped[int] = mapped_column(default=0)
    released: Mapped[int] = mapped_column(default=0)
    shipped: Mapped[int] = mapped_column(default=0)
    technical_hold: Mapped[str | None] = mapped_column(String(240))


class Task(Owned, Base):
    __tablename__ = "tasks"
    __table_args__ = (
        UniqueConstraint("batch_id", "sequence"),
        CheckConstraint("done >= 0", name="done_nonnegative"),
    )
    batch_id: Mapped[str] = mapped_column(ForeignKey("batches.id"), index=True)
    sequence: Mapped[int]
    operation_id: Mapped[str] = mapped_column(String(32))
    station_id: Mapped[str] = mapped_column(ForeignKey("stations.id"))
    name: Mapped[str] = mapped_column(String(120))
    state: Mapped[str] = mapped_column(String(24))
    operator_id: Mapped[str | None] = mapped_column(ForeignKey("people.id"))
    done: Mapped[int] = mapped_column(default=0)
    requirements: Mapped[list[dict]] = mapped_column(JSON)


class Handoff(Owned, Base):
    """A completed operation can send its full batch to exactly one next operation."""

    __tablename__ = "handoffs"
    __table_args__ = (
        CheckConstraint("quantity > 0 AND (received IS NULL OR received >= 0)", name="handoff_quantity"),
        CheckConstraint("source_area_id <> target_area_id", name="handoff_distinct_areas"),
        CheckConstraint("mode IN ('simple','strict')", name="handoff_mode"),
        CheckConstraint("state IN ('pending','transit','discrepancy','received')", name="handoff_state"),
        CheckConstraint(
            "state <> 'received' OR (received IS NOT NULL AND received=quantity)", name="handoff_balanced"
        ),
    )
    batch_id: Mapped[str] = mapped_column(ForeignKey("batches.id"))
    source_id: Mapped[str] = mapped_column(ForeignKey("tasks.id"), unique=True)
    target_id: Mapped[str] = mapped_column(ForeignKey("tasks.id"), unique=True)
    source_area_id: Mapped[str] = mapped_column(ForeignKey("workshop_areas.id"))
    target_area_id: Mapped[str] = mapped_column(ForeignKey("workshop_areas.id"))
    mode: Mapped[str] = mapped_column(String(12))
    state: Mapped[str] = mapped_column(String(16))
    quantity: Mapped[int]
    received: Mapped[int | None]
    created_at: Mapped[int] = mapped_column(BigInteger, default=now)
    events: Mapped[list[dict]] = mapped_column(JSON)


class Usage(Owned, Base):
    __tablename__ = "asset_usage"
    task_id: Mapped[str] = mapped_column(ForeignKey("tasks.id"))
    asset_id: Mapped[str] = mapped_column(ForeignKey("assets.id"))
    asset_code: Mapped[str] = mapped_column(String(40))
    source: Mapped[str] = mapped_column(String(120))
    quantity: Mapped[int]
    unit: Mapped[str] = mapped_column(String(16))
    reason: Mapped[str] = mapped_column(String(240))
    started_at: Mapped[int] = mapped_column(BigInteger, default=now)
    ended_at: Mapped[int | None] = mapped_column(BigInteger)


class Trace(Owned, Base):
    """Append-only production, inspection, disposition and shipping ledger."""

    __tablename__ = "production_records"
    batch_id: Mapped[str] = mapped_column(ForeignKey("batches.id"), index=True)
    task_id: Mapped[str | None] = mapped_column(ForeignKey("tasks.id"))
    action: Mapped[str] = mapped_column(String(32))
    measurements: Mapped[list[dict] | None] = mapped_column(JSON(none_as_null=True))
    detail: Mapped[dict | None] = mapped_column(JSON(none_as_null=True))
    quantity: Mapped[int]
    note: Mapped[str] = mapped_column(String(240))
    operator_id: Mapped[str] = mapped_column(ForeignKey("people.id"))
    operator_name: Mapped[str] = mapped_column(String(120))
    recorded_at: Mapped[int] = mapped_column(BigInteger, default=now)
    revision: Mapped[int] = mapped_column(BigInteger)


class OrderDraft(Owned, Base):
    __tablename__ = "order_drafts"
    author_id: Mapped[str] = mapped_column(ForeignKey("people.id"))
    saved_at: Mapped[int] = mapped_column(BigInteger, default=now)
    payload: Mapped[dict] = mapped_column(JSON)


class DrawingReceipt(Owned, Base):
    __tablename__ = "drawing_receipts"
    file_id: Mapped[str] = mapped_column(ForeignKey("file_revisions.id"), unique=True)
    customer: Mapped[str] = mapped_column(String(120))
    drawing_no: Mapped[str] = mapped_column(String(120))
    state: Mapped[str] = mapped_column(String(24), default="pending")
    events: Mapped[list[dict]] = mapped_column(JSON)


class Delivery(Owned, Base):
    __tablename__ = "delivery_notes"
    __table_args__ = (UniqueConstraint("workshop_id", "number"),)
    number: Mapped[str] = mapped_column(String(80))
    line_id: Mapped[str] = mapped_column(ForeignKey("order_lines.id"))
    drawing: Mapped[str] = mapped_column(String(120))
    shipped_on: Mapped[str] = mapped_column(String(10))
    allocations: Mapped[list[dict]] = mapped_column(JSON)
    actor: Mapped[str] = mapped_column(String(120))
    note: Mapped[str] = mapped_column(String(240))
    recorded_at: Mapped[int] = mapped_column(BigInteger, default=now)
