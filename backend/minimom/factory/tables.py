"""V1 workshop_id is the durable factory namespace. Area IDs identify the actual workshops."""

from sqlalchemy import (
    JSON,
    BigInteger,
    CheckConstraint,
    ForeignKey,
    Index,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
)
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
    installation_types: Mapped[dict | None] = mapped_column(JSON(none_as_null=True))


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
    profile_id: Mapped[str | None] = mapped_column(String(32))
    creation_source: Mapped[str | None] = mapped_column(String(16))
    owner_id: Mapped[str | None] = mapped_column(ForeignKey("people.id"))
    x: Mapped[float]
    z: Mapped[float]
    angle: Mapped[int]
    active: Mapped[bool] = mapped_column(default=True)


class ProductCategory(Owned, Base):
    __tablename__ = "product_categories"
    __table_args__ = (UniqueConstraint("workshop_id", "parent_id", "name"),)
    parent_id: Mapped[str | None] = mapped_column(ForeignKey("product_categories.id"))
    name: Mapped[str] = mapped_column(String(120))
    position: Mapped[int]


class Product(Owned, Base):
    __tablename__ = "products"
    __table_args__ = (
        UniqueConstraint("workshop_id", "code"),
        Index("ix_product_directory", "workshop_id", "category_id", "code"),
        Index("ix_product_customer_drawing", "workshop_id", "customer", "drawing_no"),
        Index("ix_product_parent", "workshop_id", "derived_from"),
    )
    code: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(120))
    category_id: Mapped[str | None] = mapped_column(ForeignKey("product_categories.id"))
    # Compatibility label for earlier clients. Preserve unmatched text until reviewed.
    category: Mapped[str] = mapped_column(String(120))
    material: Mapped[str] = mapped_column(String(120))
    drawing_no: Mapped[str] = mapped_column(String(120))
    part_no: Mapped[str | None] = mapped_column(String(120))
    derived_from: Mapped[str | None] = mapped_column(String(32))
    current_drawing: Mapped[str | None] = mapped_column(String(40))
    customer: Mapped[str] = mapped_column(String(120))
    active: Mapped[bool] = mapped_column(default=True)


class ProductTag(Base):
    __tablename__ = "product_tags"
    product_id: Mapped[str] = mapped_column(ForeignKey("products.id"), primary_key=True)
    name: Mapped[str] = mapped_column(String(40), primary_key=True)
    __table_args__ = (Index("ix_product_tag_name", "name", "product_id"),)


class ProductMark(Base):
    __tablename__ = "product_marks"
    product_id: Mapped[str] = mapped_column(ForeignKey("products.id"), primary_key=True)
    person_id: Mapped[str] = mapped_column(ForeignKey("people.id"), primary_key=True)
    favorite: Mapped[bool] = mapped_column(default=False)
    opened_at: Mapped[int | None] = mapped_column(BigInteger)
    __table_args__ = (Index("ix_product_recent", "person_id", "opened_at"),)


class FileRevision(Owned, Base):
    """Immutable original. Payload excluded from normal projections and covered by DB backup."""

    __tablename__ = "file_revisions"
    __table_args__ = (
        UniqueConstraint("product_id", "kind", "name", "version"),
        Index("ix_files_product_drawing", "workshop_id", "product_id", "kind", "version"),
    )
    product_id: Mapped[str | None] = mapped_column(ForeignKey("products.id"))
    area_id: Mapped[str | None] = mapped_column(ForeignKey("workshop_areas.id"))
    kind: Mapped[str] = mapped_column(String(24))
    version: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(180))
    size: Mapped[int]
    sha256: Mapped[str] = mapped_column(String(64))
    thumbnail: Mapped[str | None] = deferred(mapped_column(Text))
    content: Mapped[bytes] = deferred(mapped_column(LargeBinary, nullable=False))
    created_by: Mapped[str] = mapped_column(ForeignKey("people.id"))
    created_at: Mapped[int] = mapped_column(BigInteger, default=now)


class ResourceNumbering(Base):
    __tablename__ = "resource_numbering"
    workshop_id: Mapped[str] = mapped_column(ForeignKey("workshops.id"), primary_key=True)
    rules: Mapped[dict] = mapped_column(JSON)


class ResourceSequence(Base):
    __tablename__ = "resource_sequences"
    workshop_id: Mapped[str] = mapped_column(ForeignKey("workshops.id"), primary_key=True)
    prefix: Mapped[str] = mapped_column(String(12), primary_key=True)
    last_number: Mapped[int] = mapped_column(BigInteger)


class Resource(Owned, Base):
    __tablename__ = "resource_specs"
    __table_args__ = (UniqueConstraint("workshop_id", "code"),)
    code: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(24))
    station_kind: Mapped[str | None] = mapped_column(String(24))
    equipment_type_id: Mapped[str | None] = mapped_column(String(32))
    unit: Mapped[str] = mapped_column(String(16))
    brand: Mapped[str | None] = mapped_column(String(120))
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
    previous_storage: Mapped[dict | None] = mapped_column(JSON(none_as_null=True))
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


class ModelClient(Owned, Base):
    """An intended consumer, not a login or an API credential."""

    __tablename__ = "model_clients"
    __table_args__ = (
        UniqueConstraint("workshop_id", "code"),
        CheckConstraint("access IN ('query', 'download')", name="model_client_access"),
    )
    code: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(120))
    access: Mapped[str] = mapped_column(String(12))
    active: Mapped[bool] = mapped_column(default=True)


class ModelGrant(Base):
    """Explicit release of one immutable version to one client. No row means no access."""

    __tablename__ = "model_grants"
    model_id: Mapped[str] = mapped_column(ForeignKey("resource_models.id"), primary_key=True)
    client_id: Mapped[str] = mapped_column(ForeignKey("model_clients.id"), primary_key=True, index=True)
    revision: Mapped[int] = mapped_column(BigInteger)
    actor: Mapped[str] = mapped_column(String(120))
    recorded_at: Mapped[int] = mapped_column(BigInteger, default=now)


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
    detail_source_id: Mapped[str | None] = mapped_column(ForeignKey("resource_models.id"))
    facility_file_id: Mapped[str | None] = mapped_column(ForeignKey("file_revisions.id"))
    hidden: Mapped[bool] = mapped_column(default=False, server_default="0")
    template_id: Mapped[str | None] = mapped_column(String(32))
    shape: Mapped[str | None] = mapped_column(String(24))
    front: Mapped[int] = mapped_column(default=0, server_default="0")


class AppearanceChoice(Owned, Base):
    """Append only. A null asset selects the spec default. A null model clears the choice."""

    __tablename__ = "appearance_choices"
    __table_args__ = (Index("ix_appearance_targets", "resource_id", "asset_id", "revision"),)
    resource_id: Mapped[str] = mapped_column(ForeignKey("resource_specs.id"))
    asset_id: Mapped[str | None] = mapped_column(ForeignKey("assets.id"))
    model_id: Mapped[str | None] = mapped_column(ForeignKey("scene_models.id"))
    revision: Mapped[int] = mapped_column(BigInteger)
    recorded_at: Mapped[int] = mapped_column(BigInteger, default=now)
    actor: Mapped[str] = mapped_column(String(120))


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
    __table_args__ = (
        UniqueConstraint("product_id", "version"),
        Index("ix_process_product_state", "workshop_id", "product_id", "state"),
    )
    product_id: Mapped[str] = mapped_column(ForeignKey("products.id"))
    version: Mapped[str] = mapped_column(String(40))
    state: Mapped[str] = mapped_column(String(24), default="draft")
    drawing: Mapped[str] = mapped_column(String(120))
    inspection: Mapped[dict | None] = mapped_column(JSON(none_as_null=True))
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
    __table_args__ = (
        UniqueConstraint("workshop_id", "number"),
        Index("ix_order_calendar", "workshop_id", "due", "number"),
    )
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
    cancel_reason: Mapped[str | None] = mapped_column(String(120))
    adjustments: Mapped[list[dict] | None] = mapped_column(JSON)


class Line(Owned, Base):
    __tablename__ = "order_lines"
    __table_args__ = (CheckConstraint("quantity > 0", name="line_positive"),)
    order_id: Mapped[str] = mapped_column(ForeignKey("sales_orders.id"), index=True)
    product_id: Mapped[str] = mapped_column(ForeignKey("products.id"))
    product_name: Mapped[str] = mapped_column(String(120))
    quantity: Mapped[int]
    position: Mapped[int]


class ShiftReport(Owned, Base):
    __tablename__ = "shift_reports"
    __table_args__ = (Index("ix_shift_day", "workshop_id", "day", "shift", "revision"),)
    operator_id: Mapped[str] = mapped_column(ForeignKey("people.id"))
    operator_name: Mapped[str] = mapped_column(String(120))
    recorded_at: Mapped[int] = mapped_column(BigInteger, default=now)
    revision: Mapped[int] = mapped_column(BigInteger)
    day: Mapped[str] = mapped_column(String(10))
    shift: Mapped[str] = mapped_column(String(20))
    evidence: Mapped[dict] = mapped_column(JSON)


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
    withdrawn: Mapped[str | None] = mapped_column(String(120))
    origin_id: Mapped[str | None] = mapped_column(String(32), index=True)
    purpose: Mapped[str | None] = mapped_column(String(16))
    opening: Mapped[dict | None] = mapped_column(JSON(none_as_null=True))

    @property
    def entry_sequence(self):
        return (self.opening or {}).get("sequence", 0)

    first_article: Mapped[str | None] = mapped_column(String(16))
    scrapped: Mapped[int] = mapped_column(default=0, server_default="0")
    diverted: Mapped[int] = mapped_column(default=0, server_default="0")

    @property
    def eligible(self):
        """Parts still attributable to this lot after scrap and explicit rework splits."""
        return self.quantity - self.scrapped - self.diverted


class Task(Owned, Base):
    __tablename__ = "tasks"
    __table_args__ = (
        UniqueConstraint("batch_id", "sequence"),
        Index("ix_task_station_state", "workshop_id", "station_id", "state"),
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
    returned: Mapped[int] = mapped_column(default=0, server_default="0")


class StockMove(Owned, Base):
    __tablename__ = "stock_moves"
    asset_id: Mapped[str] = mapped_column(ForeignKey("assets.id"), index=True)
    usage_id: Mapped[str | None] = mapped_column(ForeignKey("asset_usage.id"))
    action: Mapped[str] = mapped_column(String(24))
    delta: Mapped[int]
    balance: Mapped[int]
    actor: Mapped[str] = mapped_column(String(120))
    note: Mapped[str] = mapped_column(String(240))
    revision: Mapped[int] = mapped_column(BigInteger)
    recorded_at: Mapped[int] = mapped_column(BigInteger, default=now)


class Trace(Owned, Base):
    """Append-only production, inspection, disposition and shipping ledger."""

    __tablename__ = "production_records"
    __table_args__ = (
        Index("ix_production_task_revision", "task_id", "revision"),
        Index("ix_production_time", "workshop_id", "recorded_at"),
    )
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
    adjustments: Mapped[list[dict] | None] = mapped_column(JSON)
    actor: Mapped[str] = mapped_column(String(120))
    note: Mapped[str] = mapped_column(String(240))
    recorded_at: Mapped[int] = mapped_column(BigInteger, default=now)


class MachineChannel(Owned, Base):
    """A non-transferable grant for one gateway and one installed machine."""

    __tablename__ = "machine_channels"
    __table_args__ = (UniqueConstraint("workshop_id", "active_station"),)
    asset_id: Mapped[str] = mapped_column(ForeignKey("assets.id"))
    station_id: Mapped[str] = mapped_column(ForeignKey("stations.id"))
    area_id: Mapped[str] = mapped_column(ForeignKey("workshop_areas.id"))
    active_station: Mapped[str | None] = mapped_column(String(32))
    token_hash: Mapped[str | None] = mapped_column(String(64), unique=True)
    source: Mapped[str] = mapped_column(String(120))
    controller: Mapped[str] = mapped_column(String(120))
    serial: Mapped[str] = mapped_column(String(120))
    stale_seconds: Mapped[int]
    created_at: Mapped[int] = mapped_column(BigInteger, default=now)
    revoked_at: Mapped[int | None] = mapped_column(BigInteger)
    last_sample: Mapped[dict | None] = mapped_column(JSON)
    pruned_at: Mapped[int] = mapped_column(BigInteger, default=now)


class MachineSample(Base):
    __tablename__ = "machine_samples"
    __table_args__ = (Index("ix_samples_time", "channel_id", "captured_ms"),)
    channel_id: Mapped[str] = mapped_column(ForeignKey("machine_channels.id"), primary_key=True)
    seq: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    captured_ms: Mapped[int] = mapped_column(BigInteger)
    received_ms: Mapped[int] = mapped_column(BigInteger)
    sample: Mapped[dict] = mapped_column(JSON)


class MachineService(Owned, Base):
    """Manual work on one physical machine, independent of its data channel."""

    __tablename__ = "machine_service"
    __table_args__ = (Index("ix_service_asset", "asset_id", "revision"),)
    asset_id: Mapped[str] = mapped_column(ForeignKey("assets.id"))
    station_id: Mapped[str] = mapped_column(ForeignKey("stations.id"))
    station_code: Mapped[str] = mapped_column(String(40))
    revision: Mapped[int] = mapped_column(BigInteger)
    operator_id: Mapped[str] = mapped_column(ForeignKey("people.id"))
    operator_name: Mapped[str] = mapped_column(String(120))
    recorded_at: Mapped[int] = mapped_column(BigInteger, default=now)
    category: Mapped[str] = mapped_column(String(16))
    tool: Mapped[str | None] = mapped_column(String(40))
    next_due: Mapped[str | None] = mapped_column(String(10))
    note: Mapped[str] = mapped_column(String(240))


class PointCheck(Owned, Base):
    """Frozen read-only sample and manual panel observations, even after raw data rotates."""

    __tablename__ = "point_checks"
    __table_args__ = (Index("ix_point_check_channel", "channel_id", "revision"),)
    channel_id: Mapped[str] = mapped_column(ForeignKey("machine_channels.id"))
    revision: Mapped[int] = mapped_column(BigInteger)
    operator_id: Mapped[str] = mapped_column(ForeignKey("people.id"))
    operator_name: Mapped[str] = mapped_column(String(120))
    recorded_at: Mapped[int] = mapped_column(BigInteger, default=now)
    evidence: Mapped[dict] = mapped_column(JSON)


class MonitorCase(Owned, Base):
    """Event evidence survives sample rotation. Human follow-up is not controller feedback."""

    __tablename__ = "monitor_cases"
    __table_args__ = (
        UniqueConstraint("channel_id", "event_ref"),
        Index("ix_cases_station", "station_id", "opened_at"),
    )
    station_id: Mapped[str] = mapped_column(ForeignKey("stations.id"))
    asset_id: Mapped[str | None] = mapped_column(ForeignKey("assets.id"))
    task_id: Mapped[str | None] = mapped_column(ForeignKey("tasks.id"))
    channel_id: Mapped[str | None] = mapped_column(ForeignKey("machine_channels.id"))
    event_ref: Mapped[str | None] = mapped_column(String(96))
    category: Mapped[str] = mapped_column(String(24))
    state: Mapped[str] = mapped_column(String(24))
    opened_at: Mapped[int] = mapped_column(BigInteger, default=now)
    evidence: Mapped[dict] = mapped_column(JSON)
    feedback: Mapped[dict | None] = mapped_column(JSON)
    events: Mapped[list[dict]] = mapped_column(JSON)


class ProgramIssue(Owned, Base):
    """Controlled hand-off. Originals and returns are separate immutable files."""

    __tablename__ = "program_issues"
    __table_args__ = (Index("ix_issues_station", "station_id", "created_at"),)
    station_id: Mapped[str] = mapped_column(ForeignKey("stations.id"))
    asset_id: Mapped[str] = mapped_column(ForeignKey("assets.id"))
    task_id: Mapped[str] = mapped_column(String(32))
    operation_id: Mapped[str] = mapped_column(String(32))
    version_id: Mapped[str] = mapped_column(ForeignKey("process_versions.id"))
    file_id: Mapped[str] = mapped_column(ForeignKey("file_revisions.id"))
    return_id: Mapped[str | None] = mapped_column(ForeignKey("file_revisions.id"))
    expires_at: Mapped[int] = mapped_column(BigInteger)
    comparison: Mapped[dict | None] = mapped_column(JSON)
    state: Mapped[str] = mapped_column(String(24))
    created_at: Mapped[int] = mapped_column(BigInteger, default=now)
    target: Mapped[dict] = mapped_column(JSON)
    events: Mapped[list[dict]] = mapped_column(JSON)


class AssistantRun(Owned, Base):
    """Metadata only. No prompts, provider responses, business values or secrets."""

    __tablename__ = "assistant_runs"
    __table_args__ = (Index("ix_assistant_budget", "actor_id", "started_at"),)
    actor_id: Mapped[str] = mapped_column(ForeignKey("people.id"))
    area_id: Mapped[str | None] = mapped_column(String(32))
    started_at: Mapped[int] = mapped_column(BigInteger, default=now)
    request_id: Mapped[str] = mapped_column(String(32))
    mode: Mapped[str] = mapped_column(String(24))
    status: Mapped[str] = mapped_column(String(32))
    operation: Mapped[str | None] = mapped_column(String(40))
    elapsed_ms: Mapped[int | None]


class AssistantPreferences(Base):
    __tablename__ = "assistant_preferences"

    workshop_id: Mapped[str] = mapped_column(ForeignKey("workshops.id"), primary_key=True)
    actor_id: Mapped[str] = mapped_column(ForeignKey("people.id"), primary_key=True)
    temporary: Mapped[bool] = mapped_column(default=False)
    pins: Mapped[list[str]] = mapped_column(JSON)


class AssistantThread(Owned, Base):
    __tablename__ = "assistant_threads"
    __table_args__ = (Index("ix_assistant_owner", "workshop_id", "actor_id", "updated_at"),)

    actor_id: Mapped[str] = mapped_column(ForeignKey("people.id"))
    access: Mapped[str] = mapped_column(String(64))
    title: Mapped[str] = mapped_column(String(96))
    anchor: Mapped[dict] = mapped_column(JSON)
    updated_at: Mapped[int] = mapped_column(BigInteger, default=now)
    revision: Mapped[int] = mapped_column(default=1)


class AssistantTurn(Base):
    __tablename__ = "assistant_turns"

    thread_id: Mapped[str] = mapped_column(
        ForeignKey("assistant_threads.id", ondelete="CASCADE"), primary_key=True
    )
    sequence: Mapped[int] = mapped_column(primary_key=True)
    recorded_at: Mapped[int] = mapped_column(BigInteger, index=True, default=now)
    question: Mapped[str] = mapped_column(String(360))
    snapshot: Mapped[dict] = mapped_column(JSON)


class AssistantService(Owned, Base):
    """One active and at most one expiring tested configuration per factory. No plaintext secrets."""

    __tablename__ = "assistant_services"
    __table_args__ = (UniqueConstraint("workshop_id", "slot", name="uq_assistant_service_slot"),)

    slot: Mapped[str] = mapped_column(String(12))
    options: Mapped[dict] = mapped_column(JSON)
    actor_id: Mapped[str] = mapped_column(ForeignKey("people.id"))
    changed_at: Mapped[int] = mapped_column(BigInteger, default=now)
    base: Mapped[str | None] = mapped_column(String(64))
    tested_scope: Mapped[str | None] = mapped_column(String(64))


class AssistantCredential(Base):
    __tablename__ = "assistant_credentials"

    service_id: Mapped[str] = mapped_column(
        ForeignKey("assistant_services.id", ondelete="CASCADE"), primary_key=True
    )
    encrypted: Mapped[bytes] = mapped_column(LargeBinary)


class DecisionProfile(Base):
    """Optional planning assumptions. Never merged into approved process files or order dates."""

    __tablename__ = "decision_profiles"
    workshop_id: Mapped[str] = mapped_column(ForeignKey("workshops.id"), primary_key=True)
    actor_id: Mapped[str] = mapped_column(ForeignKey("people.id"))
    changed_at: Mapped[int] = mapped_column(BigInteger, default=now)
    version: Mapped[int] = mapped_column(default=1)
    settings: Mapped[dict] = mapped_column(JSON)


class DecisionRecord(Owned, Base):
    """Time-stamped inputs and outcomes are compared at read time. No personal chat content."""

    __tablename__ = "decision_records"
    __table_args__ = (
        UniqueConstraint("workshop_id", "token", name="uq_decision_token"),
        Index("ix_decision_time", "workshop_id", "recorded_at"),
    )
    actor_id: Mapped[str | None] = mapped_column(ForeignKey("people.id"))
    token: Mapped[str] = mapped_column(String(96))
    kind: Mapped[str] = mapped_column(String(16))
    recorded_at: Mapped[int] = mapped_column(BigInteger, default=now)
    revision: Mapped[int] = mapped_column(BigInteger)
    profile_version: Mapped[int]
    evidence: Mapped[dict] = mapped_column(JSON)
