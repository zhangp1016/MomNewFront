"""Task evidence is pinned by operation ID, never by filename or station code."""

from sqlalchemy import select

from .fields import ensure
from .tables import FileRevision, Version


def common_ids(version):
    bound = {fid for step in version.operations for fid in step.get("fileIds", [])}
    return [fid for fid in version.file_ids if fid not in bound]


def task_files(version, operation_id, programs):
    step = next((s for s in version.operations if s["id"] == operation_id), None)
    if not step:
        return []
    # V0.90 programs without an operation are retained only in the technical archive.
    return [fid for fid in common_ids(version) if fid not in programs] + step.get("fileIds", [])


def may_read_task_files(local, task):
    """Use the station's own grants, even if this person has other roles elsewhere."""
    return "tasks.read" in local.grants and (
        "engineering.read" in local.grants
        or (task.operator_id == local.person_id and task.state != "completed")
    )


def usage_keys(version):
    """A former drawing/operation assignment is evidence to recheck, never a program match."""
    for i, step in enumerate(version.operations, 1):
        code = (step.get("code") or f"OP{i * 10}").casefold()
        yield step, (version.drawing, code, step["stationId"])


async def prior_uses(job, version, controlled):
    bindings = {}
    if not controlled:
        return bindings
    previous = await job.db.scalars(
        select(Version).where(
            Version.workshop_id == job.shop,
            Version.product_id == version.product_id,
            Version.state.in_(("published", "archived")),
            Version.id != version.id,
        )
    )
    for old in previous:
        common = set(common_ids(old))
        for step, key in usage_keys(old):
            for fid in controlled.intersection(common.union(step.get("fileIds", []))):
                bindings.setdefault(fid, set()).add(key)
    return bindings


async def check_documents(job, version):
    kinds = {}
    for fid in version.file_ids:
        doc = await job.get(FileRevision, fid)
        ensure(job.actor.can_view_file(fid) and doc.product_id == version.product_id, "file_denied", 403)
        ensure(doc.kind != "drawing" or doc.version == version.drawing, "drawing_mismatch")
        kinds[fid] = doc.kind
    shared = common_ids(version)
    ensure(all(kinds[fid] != "program" for fid in shared), "program_scope")
    controlled = {fid for fid, kind in kinds.items() if kind in ("program", "inspection")}
    previous = await prior_uses(job, version, controlled)
    for step, key in usage_keys(version):
        selected = [*shared, *step.get("fileIds", [])]
        ensure(all(fid in kinds for fid in selected), "file_denied", 403)
        ensure(set(step.get("requiredTypes", [])) <= {kinds[fid] for fid in selected}, "missing_documents")
        reused = any(fid in previous and key not in previous[fid] for fid in selected)
        ensure(not reused or step.get("reuseNote", "").strip(), "reuse_confirmation")
