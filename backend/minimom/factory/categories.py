"""One shared hierarchy per factory. Mutations run under the workspace revision lock."""

from collections import defaultdict
from typing import Annotated, Literal

from pydantic import Field
from sqlalchemy import delete, select, update

from .category_defaults import legacy_label
from .context import Action, Job
from .fields import Code, Id, Name, ensure
from .tables import Product, ProductCategory, ProductTag

Tags = Annotated[list[Code], Field(max_length=12)]


def normalize(value):
    return "".join(value.split()).casefold()


class Directory:
    def __init__(self, categories):
        self.nodes = {c.id: c for c in categories}
        self.children = defaultdict(list)
        for c in sorted(categories, key=lambda row: (row.position, row.name, row.id)):
            self.children[c.parent_id].append(c.id)

    @classmethod
    async def load(cls, db, factory):
        return cls(
            (await db.scalars(select(ProductCategory).where(ProductCategory.workshop_id == factory))).all()
        )

    def path(self, key):
        ids = []
        while key:
            ensure(key in self.nodes, "category_missing")
            ensure(key not in ids, "category_cycle")
            ids.insert(0, key)
            key = self.nodes[key].parent_id
        return ids

    def branch(self, key=None):
        if key:
            ensure(key in self.nodes, "category_missing")
            yield key
        for child in self.children[key]:
            yield from self.branch(child)

    def items(self):
        return [
            {"id": key, "parentId": self.nodes[key].parent_id, "name": self.nodes[key].name}
            for key in self.branch()
        ]


def manage(job):
    ensure(job.actor.stations is None and job.actor.area_id is None, "factory_directory_only", 403)


class SaveCategory(Action):
    right = "products.edit"
    kind: Literal["category.save"]
    id: Id | None = None
    parentId: Id | None = None
    name: Name

    async def execute(self, job: Job):
        manage(job)
        tree = await Directory.load(job.db, job.shop)
        parents = tree.path(self.parentId)
        ensure(not self.id or self.id in tree.nodes, "category_missing")
        ensure(self.id not in parents, "category_cycle")
        height = (
            max((len(tree.path(k)) for k in tree.branch(self.id)), default=1) - len(tree.path(self.id)) + 1
            if self.id
            else 1
        )
        ensure(len(parents) + height <= 3, "category_depth")
        name = normalize(self.name)
        ensure(name and name not in {"全部产品", "未分类", "全部分类"}, "category_name")
        siblings = tree.children[self.parentId]
        ensure(
            not any(k != self.id and normalize(tree.nodes[k].name) == name for k in siblings),
            "category_duplicate",
        )
        node = tree.nodes.get(self.id) or ProductCategory(workshop_id=job.shop)
        old = node.name
        if not self.id or self.parentId != node.parent_id:
            node.position = 1 + max((tree.nodes[k].position for k in siblings), default=-1)
        node.parent_id, node.name = self.parentId, self.name
        await job.put(node)
        if self.id and old != node.name:
            await job.db.execute(
                update(Product)
                .where(Product.workshop_id == job.shop, Product.category_id == node.id)
                .values(category=node.name)
            )
        path = " / ".join([tree.nodes[k].name for k in parents] + [self.name])
        return node.id, f"调整分类 {old} → {path}" if old else f"新增分类 {path}"


class DeleteCategory(Action):
    right = "products.edit"
    kind: Literal["category.delete"]
    id: Id

    async def execute(self, job: Job):
        manage(job)
        node = await job.get(ProductCategory, self.id)
        for table, link in ((ProductCategory, ProductCategory.parent_id), (Product, Product.category_id)):
            ensure(
                not await job.db.scalar(
                    select(table.id).where(table.workshop_id == job.shop, link == self.id).limit(1)
                ),
                "category_in_use",
            )
        await job.db.delete(node)
        return node.id, f"删除空分类 {node.name}"


class MoveProducts(Action):
    right = "products.edit"
    kind: Literal["product.classify"]
    productIds: Annotated[list[Id], Field(min_length=1, max_length=200)]
    categoryId: Id | None

    async def execute(self, job: Job):
        dest = (await job.get(ProductCategory, self.categoryId)).name if self.categoryId else "未分类"
        rows = (
            await job.db.scalars(
                select(Product)
                .where(Product.workshop_id == job.shop, Product.id.in_(self.productIds))
                .order_by(Product.code)
            )
        ).all()
        ensure(len(rows) == len(self.productIds), "product_selection")
        for item in rows:
            item.category_id, item.category = self.categoryId, dest
        codes = "、".join(row.code for row in rows)
        return self.categoryId or rows[0].id, f"归类 {len(rows)} 个产品至 {dest} · {codes}"


async def resolve_category(job, product, command):
    if "categoryId" in command.model_fields_set:
        if command.categoryId:
            node = await job.get(ProductCategory, command.categoryId)
            product.category_id, product.category = node.id, node.name
        elif not command.id or product.category_id or not product.category:
            product.category_id, product.category = None, "未分类"
        return
    if not command.category:
        if not command.id:
            product.category = "未分类"
        return
    # Old form submissions still carry text. Keep unresolved labels for review, never create nodes implicitly.
    if command.id and command.category == product.category:
        return
    label, tag = legacy_label(
        command.category, command.code, command.name, command.drawingNo, command.customer
    )
    nodes = (
        await job.db.scalars(select(ProductCategory).where(ProductCategory.workshop_id == job.shop))
    ).all()
    matches = [c for c in nodes if label and normalize(c.name) == normalize(label)]
    if len(matches) == 1:
        product.category_id, product.category = matches[0].id, matches[0].name
    else:
        product.category_id, product.category = None, "未分类" if tag else command.category
    return tag


async def save_tags(job, product, tags, legacy_tag=None):
    if tags is None:
        if not legacy_tag:
            return
        tags = list(await job.db.scalars(select(ProductTag.name).where(ProductTag.product_id == product.id)))
    values = {}
    for value in [*tags, *([legacy_tag] if legacy_tag else [])]:
        ensure(not any(ch in value for ch in ",，、;；"), "product_tag")
        values.setdefault(normalize(value), value)
    ensure(len(values) <= 12, "product_tag")
    await job.db.execute(delete(ProductTag).where(ProductTag.product_id == product.id))
    job.db.add_all(ProductTag(product_id=product.id, name=name) for name in values.values())


async def read_tags(db, product_ids):
    tags = defaultdict(list)
    if product_ids:
        for pid, name in await db.execute(
            select(ProductTag.product_id, ProductTag.name)
            .where(ProductTag.product_id.in_(product_ids))
            .order_by(ProductTag.name)
        ):
            tags[pid].append(name)
    return tags
