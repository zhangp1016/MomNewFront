"""Task evidence is pinned by operation ID, never by filename or station code."""

from .fields import ensure
from .tables import FileRevision


def common_ids(version):
    bound = {fid for step in version.operations for fid in step.get("fileIds", [])}
    return [fid for fid in version.file_ids if fid not in bound]


def task_files(version, operation_id, programs):
    step = next((s for s in version.operations if s["id"] == operation_id), None)
    if not step:
        return []
    # V0.90 programs without an operation are retained only in the technical archive.
    return [fid for fid in common_ids(version) if fid not in programs] + step.get("fileIds", [])


async def check_documents(job, version):
    kinds = {}
    for fid in version.file_ids:
        doc = await job.get(FileRevision, fid)
        ensure(job.actor.can_view_file(fid) and doc.product_id == version.product_id, "file_denied", 403)
        kinds[fid] = doc.kind
    shared = common_ids(version)
    ensure(all(kinds[fid] != "program" for fid in shared), "program_scope")
    for step in version.operations:
        selected = [*shared, *step.get("fileIds", [])]
        ensure(all(fid in kinds for fid in selected), "file_denied", 403)
        ensure(set(step.get("requiredTypes", [])) <= {kinds[fid] for fid in selected}, "missing_documents")
