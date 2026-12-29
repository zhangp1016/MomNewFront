"""Read-only distribution of original training documents. No unpack to the host."""

import hashlib
import json
from pathlib import Path
from zipfile import ZipFile

from .parts import PACKS
from .programs import listing, op_id

KIT = Path(__file__).with_name("kit.zip")


def entries(p, *, process_only=False):
    documents = {
        "drawing": ("drawing", p.key + "-DWG.pdf"),
        "image": ("image", p.key + ".jpg"),
        "model": ("part", p.key + ".step"),
        "route": ("route", p.key + "-RT.pdf"),
        "step1": ("process", p.key + "-OP10.pdf"),
        "step2": ("process", p.key + "-OP20.pdf"),
        "nc1": ("program", op_id(p, 1)),
        "nc2": ("program", op_id(p, 2)),
        "quality": ("inspection", p.key + "-QC.pdf"),
    }
    if process_only:
        return {k: v for k, v in documents.items() if k not in ("drawing", "image", "model")}
    return documents


def open_kit(path=KIT, *, parts=PACKS, process_only=False, program_listing=listing):
    result = {}
    numbers = set()
    with ZipFile(path) as bundle:
        expected = json.loads(bundle.read("manifest.json"))
        seen = set()
        for p in parts:
            record = result[p.key] = {}
            for key, (kind, name) in entries(p, process_only=process_only).items():
                fn = p.key + "/" + name
                if bundle.getinfo(fn).file_size > 4_000_000:
                    raise ValueError("Unexpected training document size: " + fn)
                data = bundle.read(fn)
                if not data or hashlib.sha256(data).hexdigest() != expected[fn] or fn in seen:
                    raise ValueError("Training file does not match manifest: " + fn)
                seen.add(fn)
                if kind == "program":
                    stage = int(key[-1])
                    number = p.program(stage)
                    if number in numbers or data != program_listing(p, stage):
                        raise ValueError("Check NC program or number: " + name)
                    numbers.add(number)
                record[key] = (kind, name, data)
        if set(expected) != seen or sorted(bundle.namelist()) != sorted([*seen, "manifest.json"]):
            raise ValueError("Unexpected training files")
    return result
