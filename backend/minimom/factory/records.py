"""Production history is written inside the same transaction as each state change."""

from .context import Job
from .tables import Batch, Task, Trace


def trace(
    job: Job,
    batch: Batch,
    action: str,
    quantity: int,
    note: str,
    task: Task | None = None,
    measurements: list[dict] | None = None,
):
    job.db.add(
        Trace(
            workshop_id=job.shop,
            batch_id=batch.id,
            task_id=task.id if task else None,
            action=action,
            quantity=quantity,
            note=note,
            measurements=measurements,
            operator_id=job.actor.person_id,
            operator_name=job.actor.name,
            revision=job.revision,
        )
    )
