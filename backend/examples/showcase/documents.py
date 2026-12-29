"""Make the training pack and verify contents. No dependency on a running factory."""

import json
from hashlib import sha256
from shutil import copyfile
from zipfile import ZIP_DEFLATED, ZipFile

from PIL import Image
from pypdf import PdfReader

from ..experience.cards import Card, inspection
from ..experience.kit import entries
from ..experience.paper import ACCENT, BLUE, MUTE, NAVY, ROOT, TEAL
from ..experience.programs import op_id
from .drawing import Sheet
from .parts import BY_CODE, INCOMING, PARTS, SIGNOFF
from .routing import KIT, OPS, bundle, listing


def route(p):
    c = Card(p, "RT", "机械加工工艺过程卡")
    c.image(p, 11, 110, 70)
    c.label(88, 152, "产品系列", p.line, 48)
    c.label(146, 152, "工艺路线", "   →   ".join(p.names), 139)
    c.label(
        88,
        132,
        "流转要求",
        "车削完工按批转交铣削车间。接收时核对图号、图版和实物数量。"
        if p.pcd
        else "按工序号顺序流转。核对转序数量与图版，合格件与待判件分区。",
        195,
    )
    c.txt(88, 115, p.focus, 3.45, True, TEAL)
    rows = []
    for i, (setup, tools, _, check, tool) in enumerate(OPS[p.code]):
        rows.append(
            (
                f"{i + 1}0",
                (p.names[i], p.stations[i]),
                (setup, tools),
                (check, "首件与换刀后复查"),
                (p.program(i + 1), tool),
            )
        )
    rows.append(
        (
            "30",
            ("终检", p.stations[2]),
            ("清洁分盘并核对来料批号", "校准量具按检验卡选用"),
            ("逐项记录实测值", "超差隔离，合格后放行"),
            ("QC", "检验卡"),
        )
    )
    c.table(
        103,
        [17, 57, 87, 74, 40],
        ["序号", "工序 / 工位", "装夹 / 装备", "核查 / 送检", "程序 / 刀位"],
        rows,
        18,
    )
    c.txt(11, 32, "包装及交付    " + p.handling, 3.45, True, NAVY)
    c.record(["编制", "技术复核", "批准", "日期"])
    c.end()


def step_card(p, stage):
    op = f"OP{stage}0"
    c = Card(p, op, "机械加工工序卡   /   " + op)
    setup, tools, work, check, tool = OPS[p.code][stage - 1]
    c.image(p, 209, 105, 77)
    c.txt(11, 150, p.stations[stage - 1] + "    /    " + p.names[stage - 1], 5.5, True, BLUE)
    c.label(11, 139, "装夹基准", setup, 95)
    c.label(111, 139, "主要刀具", tools, 94)
    c.label(11, 121, "关联清单", op_id(p, stage), 105)
    c.label(125, 121, "程序识别", p.program(stage) + "   /   " + tool, 78)
    c.table(
        101,
        [17, 38, 148, 72],
        ["步号", "工步", "工步内容", "核查要点"],
        [
            (
                "01",
                "转入检查",
                "核对图版、材质、毛坯和领料批号。"
                if stage == 1
                else "核对上序流转数量、基准与随批检验记录。",
                "批号与图样一致",
            ),
            ("02", "本序加工", work, check),
            (
                "03",
                "转交",
                "首件与换刀后复核。清除毛刺并检查外观，异常件隔离并登记。",
                "按批转交终检" if stage == 2 else "记录工序进度与转出数量",
            ),
        ],
        12,
    )
    c.txt(11, 46, "图样要求    " + p.focus, 3.55, True, TEAL)
    c.txt(11, 37, "批次隔离    " + p.handling, 3.32, False, MUTE)
    c.txt(286, 37, "程序仅含离线核对注释，禁止上机", 3.32, True, ACCENT, "right")
    c.record(["批次", "操作人", "首件确认", "日期"])
    c.end()


def publish_pack(archive, parts, *, process_only=False):
    manifest = {}
    package = archive.with_suffix(".new")
    with ZipFile(package, "w", compression=ZIP_DEFLATED) as out:
        for p in parts:
            dest = ROOT / p.key
            if process_only:
                dest.mkdir(exist_ok=True)
                key = BY_CODE[p.code].key
                copyfile(ROOT / key / (key + ".jpg"), dest / (p.key + ".jpg"))
            with Image.open(dest / (p.key + ".jpg")) as photo:
                assert photo.size == (1500, 1000)
                photo.verify()
            if not process_only:
                Sheet(p)
            route(p)
            inspection(p)
            for stage in (1, 2):
                step_card(p, stage)
                (dest / op_id(p, stage)).write_bytes(listing(p, stage))
            for _, name in entries(p, process_only=process_only).values():
                path = dest / name
                if path.suffix == ".pdf":
                    pdf = PdfReader(path)
                    assert len(pdf.pages) == 1
                    content = pdf.pages[0].extract_text()
                    assert p.ref in content and p.title in content and "禁止投产" in content
                data = path.read_bytes()
                key = p.key + "/" + name
                manifest[key] = sha256(data).hexdigest()
                out.writestr(key, data)
        out.writestr("manifest.json", json.dumps(manifest, sort_keys=True, indent=2))
    package.replace(archive)
    print(archive.name, len(manifest), "documents,", archive.stat().st_size, "bytes")


def publish():
    publish_pack(KIT, PARTS)
    publish_pack(KIT.with_name("incoming.zip"), (INCOMING,))
    publish_pack(KIT.with_name("signoff.zip"), (SIGNOFF,), process_only=True)
    assert len(bundle()) == len(PARTS)


if __name__ == "__main__":
    publish()
