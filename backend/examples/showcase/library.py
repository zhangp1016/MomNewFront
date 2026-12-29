"""Integrity verification for the optional, non-production engineering models."""

import json
from hashlib import sha256
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from ..experience.expansion_parts import EXTRA_PARTS
from ..experience.parts import PRODUCTS
from .parts import PARTS

STOCK = (*PRODUCTS, *EXTRA_PARTS, *PARTS)
TOOLS = {
    **{"RM-" + p.code: f"{p.title} · {p.material} · 毛坯 {p.stock} mm" for p in STOCK},
    **{
        "MC-" + code: "机床简化包络，省略外罩和运动约束"
        for code in ("TC-01", "TC-02", "VMC-01", "VMC-02", "VMC-03")
    },
    "FC-01": "软爪三件组毛坯，未加工夹持面",
    "FC-02": "法兰定位芯轴，示意定位段 Ø42",
    "FC-03": "平口钳，钳口宽 160",
    "TA-01": "外圆刀杆与刀片简化体",
    "TA-02": "面铣刀与刀柄 Ø50 包络",
    "TA-03": "钻头 Ø9 与刀柄包络，不含刃口",
}
MODELS = Path(__file__).with_name("resources.zip")


def package(payload):
    with ZipFile(MODELS, "w", compression=ZIP_DEFLATED) as out:
        for code, data in payload.items():
            out.writestr(code + "-R1.step", data)
        out.writestr(
            "manifest.json",
            json.dumps({k: sha256(v).hexdigest() for k, v in payload.items()}, sort_keys=True),
        )
    print(len(read_models()), "STEP resources checked")


def read_models():
    with ZipFile(MODELS) as src:
        expected = json.loads(src.read("manifest.json"))
        if set(expected) != set(TOOLS) or len(src.namelist()) != len(expected) + 1:
            raise ValueError("Unknown resource model set")
        files = {}
        for code, digest in expected.items():
            name = code + "-R1.step"
            if src.getinfo(name).file_size > 4000000:
                raise ValueError(name)
            body = src.read(name)
            if sha256(body).hexdigest() != digest or not body.startswith(b"ISO-10303-21;"):
                raise ValueError(name)
            files[code] = (name, body)
        return files
