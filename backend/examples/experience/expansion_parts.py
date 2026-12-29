"""Six additional teaching parts on the second group of demonstration machines."""

from dataclasses import replace
from pathlib import Path

from .parts import PRODUCTS

SUPPLEMENT = Path(__file__).with_name("expansion.zip")
CHANGEOVER = Path(__file__).with_name("changeover.zip")


def variant(base, code, title, stock, stations, **features):
    reference = next(p for p in PRODUCTS if p.code == base)
    return replace(
        reference,
        code=code,
        title=title,
        stock=stock,
        stations=stations,
        state="published",
        drawing="A",
        **features,
    )


EXTRA_PARTS = (
    variant(
        "Z-102",
        "Z-103",
        "滚轮支承轴",
        "Ø40 × 90",
        ("TC-03", "TC-04", "QC-01"),
        profile=((18, 36), (42, 28), (24, 18)),
    ),
    variant(
        "T-202",
        "T-203",
        "止推轴套",
        "Ø48 × 46",
        ("TC-04", "TC-05", "QC-01"),
        profile=((10, 44), (30, 34)),
        bore=24,
    ),
    variant(
        "F-302",
        "F-303",
        "八孔泵盖法兰",
        "Ø120 × 24",
        ("TC-05", "VMC-06", "QC-02"),
        profile=((18, 116),),
        bore=48,
        pcd=90,
        holes=8,
    ),
    variant(
        "B-402",
        "B-403",
        "电机安装底板",
        "144 × 92 × 22",
        ("VMC-04", "VMC-05", "QC-02"),
        box=(140, 88, 18),
        pitch=(108, 64),
    ),
    variant(
        "D-501",
        "D-503",
        "滑台导向块",
        "108 × 68 × 26",
        ("VMC-05", "VMC-06", "QC-02"),
        box=(104, 64, 22),
        pitch=(80, 44),
        groove=(18, 7),
    ),
    variant(
        "K-602",
        "K-603",
        "双槽张紧板",
        "136 × 84 × 20",
        ("VMC-06", "VMC-04", "QC-02"),
        box=(132, 80, 16),
        slot=(74, 14, (-20, 20)),
    ),
)

# Keep the original packages for work already reported on VMC-04.
REDIRECT = {"B-403": "VMC-01", "K-603": "VMC-03"}
REVISED = tuple(
    replace(
        part,
        stations=tuple(REDIRECT[part.code] if s == "VMC-04" else s for s in part.stations),
        process_revision=2,
    )
    for part in EXTRA_PARTS
    if part.code in REDIRECT
)
