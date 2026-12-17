"""Drawing intake is independent of orders. Supplied revisions stay traceable after filing."""

from typing import Literal

from sqlalchemy import select

from .context import Action, Job
from .engineering import decision
from .fields import Code, Id, Name, Note, ensure
from .files import Original
from .tables import DrawingReceipt, FileRevision, Product


async def existing_drawings(job, product_id, version):
    return list(
        await job.db.scalars(
            select(FileRevision).where(
                FileRevision.workshop_id == job.shop,
                FileRevision.product_id == product_id,
                FileRevision.kind == "drawing",
                FileRevision.version == version,
            )
        )
    )


class ReceiveDrawing(Original):
    right = "drawings.receive"
    kind: Literal["drawing.upload"]
    customer: Name
    drawingNo: Name
    note: Note = ""

    async def execute(self, job: Job):
        doc = await self.save(job, "drawing", None)
        # Compare within the customer + drawing identity. Never return another customer's metadata.
        previous = await job.db.scalars(
            select(FileRevision)
            .join(DrawingReceipt, DrawingReceipt.file_id == FileRevision.id)
            .where(
                DrawingReceipt.workshop_id == job.shop,
                DrawingReceipt.customer == self.customer,
                DrawingReceipt.drawing_no == self.drawingNo,
                DrawingReceipt.state != "rejected",
                FileRevision.version == self.version,
            )
        )
        old = list(previous)
        old.extend(
            await job.db.scalars(
                select(FileRevision)
                .join(Product)
                .where(
                    Product.workshop_id == job.shop,
                    Product.customer == self.customer,
                    Product.drawing_no == self.drawingNo,
                    FileRevision.kind == "drawing",
                    FileRevision.version == self.version,
                )
            )
        )
        ensure(all(f.sha256 != doc.sha256 for f in old), "drawing_duplicate")
        state = "conflict" if old else "pending"
        event = {**decision(job, "receive", self.note), "version": doc.version, "conflict": bool(old)}
        item = await job.put(
            DrawingReceipt(
                workshop_id=job.shop,
                file_id=doc.id,
                customer=self.customer,
                drawing_no=self.drawingNo,
                state=state,
                events=[event],
            )
        )
        return item.id, f"接收图纸 {self.drawingNo} · {doc.version}"


class FileDrawing(Action):
    right = "drawings.receive"
    kind: Literal["drawing.decide"]
    id: Id
    action: Literal["file", "reject"]
    productId: Id | None = None
    version: Code | None = None
    note: Note = ""

    async def execute(self, job: Job):
        item = await job.get(DrawingReceipt, self.id)
        ensure(job.actor.can_view_file(item.file_id), "not_found", 404)
        ensure(item.state in ("pending", "conflict"), "invalid_state")
        ensure(self.note, "reason_required", 422)
        event = decision(job, self.action, self.note)
        if self.action == "reject":
            item.state = "rejected"
        else:
            ensure(self.productId, "product_required", 422)
            product = await job.get(Product, self.productId)
            ensure(product.active, "product_disabled")
            ensure(
                (product.customer, product.drawing_no) == (item.customer, item.drawing_no), "drawing_identity"
            )
            original = await job.get(FileRevision, item.file_id)
            version = self.version or original.version
            current = await existing_drawings(job, product.id, version)
            ensure(not current, "drawing_conflict")
            doc = original
            if version != original.version:
                # A new confirmed revision is a separate reference. Keep the received original intact.
                await job.db.refresh(original, ["content"])
                doc = await job.put(
                    FileRevision(
                        workshop_id=job.shop,
                        product_id=product.id,
                        kind="drawing",
                        area_id=original.area_id,
                        created_by=job.actor.person_id,
                        name=original.name,
                        version=version,
                        size=original.size,
                        sha256=original.sha256,
                        content=original.content,
                    )
                )
            else:
                original.product_id = product.id
            event.update(productId=product.id, version=version, fileId=doc.id)
            item.state = "filed"
        item.events = [*item.events, event]
        return (
            item.id,
            f"来图 {item.drawing_no} · {'归档' if self.action == 'file' else '退回'} · {self.note}",
        )


class EffectiveDrawing(Action):
    right = "changes.manage"
    kind: Literal["drawing.effect"]
    id: Id
    note: Name

    async def execute(self, job):
        ensure(job.actor.can_view_file(self.id), "not_found", 404)
        doc = await job.get(FileRevision, self.id)
        ensure(doc.product_id and doc.kind == "drawing", "drawing_identity")
        product = await job.get(Product, doc.product_id)
        ensure(product.active and product.current_drawing != doc.version, "invalid_state")
        ensure(len(await existing_drawings(job, product.id, doc.version)) == 1, "drawing_conflict")
        product.current_drawing = doc.version
        return product.id, f"{product.code} · 新批次适用图版 {doc.version} · {self.note}"
