"""Factory product directory, independent tags and private reading preferences."""

import sqlalchemy as sa
from alembic import op

from minimom.factory.category_defaults import legacy_label, seed_categories

revision = "0010_product_catalog"
down_revision = "0009_appearances"
branch_labels = None
depends_on = None


def upgrade():
    categories = op.create_table(
        "product_categories",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("workshop_id", sa.String(96), sa.ForeignKey("workshops.id"), nullable=False),
        sa.Column("parent_id", sa.String(32), sa.ForeignKey("product_categories.id")),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.UniqueConstraint("workshop_id", "parent_id", "name"),
    )
    op.create_index("ix_product_categories_workshop_id", "product_categories", ["workshop_id"])
    op.execute("ALTER TABLE products ADD COLUMN category_id VARCHAR(32) REFERENCES product_categories(id)")
    tags = op.create_table(
        "product_tags",
        sa.Column("product_id", sa.String(32), sa.ForeignKey("products.id"), primary_key=True),
        sa.Column("name", sa.String(40), primary_key=True),
    )
    op.create_index("ix_product_tag_name", "product_tags", ["name", "product_id"])
    op.create_table(
        "product_marks",
        sa.Column("product_id", sa.String(32), sa.ForeignKey("products.id"), primary_key=True),
        sa.Column("person_id", sa.String(96), sa.ForeignKey("people.id"), primary_key=True),
        sa.Column("favorite", sa.Boolean(), nullable=False),
        sa.Column("opened_at", sa.BigInteger()),
    )
    op.create_index("ix_product_recent", "product_marks", ["person_id", "opened_at"])
    db = op.get_bind()
    for shop in db.scalars(sa.text("SELECT id FROM factories")).all():
        rows = list(seed_categories(shop))
        db.execute(categories.insert(), rows)
        directory = {row["name"]: row["id"] for row in rows}
        existing = db.execute(
            sa.text(
                "SELECT id, category, code, name, drawing_no, customer FROM products WHERE workshop_id=:shop"
            ),
            {"shop": shop},
        ).all()
        updates, marks = [], []
        for item in existing:
            label, tag = legacy_label(item.category, item.code, item.name, item.drawing_no, item.customer)
            if tag:
                marks.append(dict(product_id=item.id, name=tag))
            if label in directory or tag:
                updates.append(dict(id=item.id, label=label or "未分类", cid=directory.get(label)))
        if marks:
            db.execute(tags.insert(), marks)
        if updates:
            db.execute(
                sa.text("UPDATE products SET category_id=:cid, category=:label WHERE id=:id"),
                updates,
            )
    op.create_index("ix_product_directory", "products", ["workshop_id", "category_id", "code"])
    op.create_index("ix_product_customer_drawing", "products", ["workshop_id", "customer", "drawing_no"])
    op.create_index("ix_product_parent", "products", ["workshop_id", "derived_from"])
    op.create_index("ix_process_product_state", "process_versions", ["workshop_id", "product_id", "state"])
    op.create_index(
        "ix_files_product_drawing", "file_revisions", ["workshop_id", "product_id", "kind", "version"]
    )


def downgrade():
    raise RuntimeError("Restore a pre-upgrade backup to preserve category and product relationships.")
