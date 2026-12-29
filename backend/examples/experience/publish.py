"""Build the checked document kit and its indexed, single-file review copy."""

import hashlib
import json
from io import BytesIO
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from PIL import Image
from pypdf import PdfReader, PdfWriter

from .cards import inspection, route, step_card
from .drawings import Drawing
from .kit import KIT, entries, open_kit
from .paper import ACCENT, BLUE, LIGHT, MUTE, NAVY, ROOT, RULE, TEAL, WHITE, Paper
from .parts import PACKS
from .programs import listing

ORDER = sorted(PACKS, key=lambda p: (p.family not in "ZTF", "ZTFBDK".index(p.family), p.key))
NAMES = {
    "drawing": "零件图",
    "route": "工艺过程卡",
    "step1": "工序 10",
    "step2": "工序 20",
    "quality": "成品检验记录卡",
}


def front():
    c = Paper(ROOT / "cover.pdf", "星桥精密 · 教学零件资料册")
    c.rect(0, 0, 297, 210, NAVY)
    c.txt(15, 192, "MiniMOM     /     V0.99.29", 4.3, True, WHITE)
    c.txt(281, 192, "01    /    67", 3.7, False, WHITE, "right")
    c.line(15, 184, 282, 184, 0.27, "#496078")
    c.txt(15, 155, "星桥精密", 12, True, WHITE)
    c.txt(15, 139, "机加工零件资料册", 9, True, "#86dbd2")
    c.txt(15, 118, "12 种零件      13 套图版", 4.7, True, WHITE)
    c.txt(15, 106, "车削、铣削、跨车间协同与质量追溯", 3.85, False, WHITE)
    c.txt(15, 77, "使用方法", 3.8, True, "#86dbd2")
    for i, s in enumerate(
        [
            "在体验工厂按产品编号检索，打开工艺版。",
            "每套依次收录零件图、工艺过程卡、两张",
            "工序卡及检验卡。STEP 实体、产品图片",
            "和程序清单可在产品档案中按权限取件。",
        ]
    ):
        c.txt(15, 66 - 7.2 * i, s, 3.78, False, WHITE)
    for i, p in enumerate([ORDER[k] for k in (1, 3, 6, 8, 10, 12)]):
        x = 124 + 80 * (i % 2)
        y = 126 - 52.4 * (i // 2)
        c.image(p, x, y, 76.5)
    c.line(15, 17, 282, 17, 0.24, "#496078")
    c.txt(15, 8, "虚构工厂与原创教学件。未经工程签审，禁止投产或上机。", 3.5, True, "#a9d9dc")
    c.end()
    c = Paper(ROOT / "contents.pdf", "资料索引")
    c.txt(12, 190, "按零件图号查阅", 7.8, True, NAVY)
    c.txt(285, 191, "02    /    67", 3.7, True, MUTE, "right")
    c.txt(12, 179, "PDF 书签可展开至单张工序卡。下载清单时，核对图版及两道工序的程序号。", 3.9, False, BLUE)
    c.rect(12, 161, 273, 10, NAVY)
    positions = (16, 52, 99, 142, 178, 215, 251)
    for x, v in zip(
        positions, ["图号", "名称", "材料", "图版 / 工艺", "工序 10", "工序 20", "页码"], strict=True
    ):
        c.txt(x, 164.3, v, 3.5, True, WHITE)
    for i, p in enumerate(ORDER):
        y = 154 - 10.1 * i
        if i % 2 == 0:
            c.rect(12, y - 3, 273, 10.1, LIGHT)
        page = 3 + i * 5
        row = [
            p.ref,
            p.title,
            p.material,
            p.drawing + "  /  " + p.version,
            p.program(1),
            p.program(2),
            f"{page:02d} - {page + 4:02d}",
        ]
        for j, (x, v) in enumerate(zip(positions, row, strict=True)):
            c.txt(x, y, v, 3.64, j in (0, 1), TEAL if j in (0, 6) else NAVY)
    c.line(12, 27, 285, 27, 0.28, RULE)
    c.txt(
        12,
        19,
        "换版练习    /    HX-F-301 由 A 版的四个 Ø7 通孔改为 B 版的四个 Ø9 通孔。分度圆与厚度保持不变。",
        3.58,
        True,
        ACCENT,
    )
    c.txt(
        12,
        10,
        "图纸为 A3，工艺及检验卡为 A4，纸质复核请按原始尺寸打印。客户、材料批次、测量值均为体验示例。",
        3.38,
        False,
        MUTE,
    )
    c.end()


def check_pdf(raw, p, name):
    reader = PdfReader(BytesIO(raw))
    assert len(reader.pages) == 1
    page = reader.pages[0]
    width = 420 if name == "drawing" else 297
    assert abs(float(page.mediabox.width) * 25.4 / 72 - width) < 0.01
    text = page.extract_text()
    assert p.title in text and p.ref in text and "禁止投产" in text and "\ufffd" not in text, (p.key, name)
    if name in ("step1", "step2"):
        assert p.program(int(name[-1])) in text
    if name == "quality":
        assert all(f"{n - t:.2f}" in text and f"{n + t:.2f}" in text for _, n, t, _ in p.features)
    return page


def write(bundle, name, data):
    info = ZipInfo(name, date_time=(2026, 12, 18, 0, 0, 0))
    bundle.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=8)


def add_part(bundle, p, manifest, writer=None, *, process_only=False):
    if not process_only:
        Drawing(p).draw(p)
    route(p)
    step_card(p, 1)
    step_card(p, 2)
    inspection(p)
    parent = writer.add_outline_item(p.key + "   " + p.title, len(writer.pages)) if writer else None
    for key, (_, name) in entries(p, process_only=process_only).items():
        path = ROOT / p.key / name
        if key.startswith("nc"):
            path.write_bytes(listing(p, int(key[-1])))
        raw = path.read_bytes()
        if key in NAMES:
            page = check_pdf(raw, p, key)
            if writer:
                writer.add_outline_item(NAMES[key], len(writer.pages), parent=parent)
                writer.add_page(page)
        if key == "image":
            with Image.open(path) as img:
                assert img.size == (1350, 900) and img.format == "JPEG"
                img.verify()
        if key == "model":
            assert b"MANIFOLD_SOLID_BREP" in raw
        fn = p.key + "/" + name
        write(bundle, fn, raw)
        manifest[fn] = hashlib.sha256(raw).hexdigest()
    print(p.key, "verified", flush=True)


def build_supplement(*, process_only=False):
    from .expansion_parts import CHANGEOVER, EXTRA_PARTS, REVISED, SUPPLEMENT

    archive, parts = (CHANGEOVER, REVISED) if process_only else (SUPPLEMENT, EXTRA_PARTS)
    manifest = {}
    target = ROOT / archive.name
    with ZipFile(target, "w") as bundle:
        for p in parts:
            add_part(bundle, p, manifest, process_only=process_only)
        write(bundle, "manifest.json", json.dumps(manifest, sort_keys=True, indent=2).encode())
    open_kit(target, parts=parts, process_only=process_only)
    archive.write_bytes(target.read_bytes())
    print(len(manifest), "documents", archive.stat().st_size)


def build():
    front()
    writer = PdfWriter()
    writer.add_metadata({"/Title": "星桥精密 · 机加工零件资料册", "/Author": "MiniMOM | V0.99.29"})
    for intro in ("cover", "contents"):
        writer.append(ROOT / (intro + ".pdf"))
    writer.add_outline_item("图号索引", 1)
    manifest = {}
    target = ROOT / "kit.zip"
    with ZipFile(target, "w") as bundle:
        for p in ORDER:
            add_part(bundle, p, manifest, writer)
        write(bundle, "manifest.json", json.dumps(manifest, sort_keys=True, indent=2).encode())
    assert len(writer.pages) == 67
    writer.compress_identical_objects()
    writer.write(ROOT / "MiniMOM-V0.99.29.pdf")
    open_kit(target)
    KIT.write_bytes(target.read_bytes())
    print(len(manifest), "documents", KIT.stat().st_size)


if __name__ == "__main__":
    build()
