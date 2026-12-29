"""Operation plans and offline, comment-only NC excerpts. Never a machine postprocessor."""

from pathlib import Path

from ..experience.kit import open_kit
from .parts import PARTS

KIT = Path(__file__).with_name("showcase.zip")

# Setup, tool set, checkpoints and representative NC tool identifier.
OPS = {
    "H-701": (
        (
            "毛坯端面与外圆分两装定位",
            "外圆刀 / 镗孔刀",
            "粗精车三级外圆和两处台阶，精镗轴承孔。复核法兰背面和凸台高度。",
            "轴承孔与两处台阶",
            "T04",
        ),
        (
            "以内孔定心，法兰背面支承",
            "定心钻 / 麻花钻 / 平底锪钻",
            "按分度圆定位六孔，锪平底沉孔。检查凸台与沉孔间的完整边缘。",
            "孔距、沉孔直径与深度",
            "T08",
        ),
    ),
    "H-702": (
        (
            "分段软爪夹持，复核圆度",
            "外圆刀 / 内孔精镗刀",
            "车导向段、法兰外形和两端面，精镗中心孔。复测卸夹后孔径。",
            "导向内孔和外径",
            "T04",
        ),
        (
            "以端面支承，中心孔定心",
            "定心钻 / 麻花钻",
            "四孔等分，按对置孔成组复核，清理孔口翻边和残屑。",
            "孔径与分度圆",
            "T08",
        ),
    ),
    "E-703": (
        (
            "软爪定位，校正端面与外圆",
            "外圆刀 / 镗刀 / 端面槽刀",
            "车两端面、内外圆和密封环槽，清洁后复查槽口两侧棱边。",
            "环槽内外径及槽深",
            "T03",
        ),
        (
            "定位芯轴支承，密封面朝上",
            "定心钻 / 麻花钻",
            "按圆周分度加工八孔，对置检查孔距。保护环槽与密封面。",
            "分度孔与密封面完整性",
            "T08",
        ),
    ),
    "T-704": (
        (
            "端面找正，分装夹持外圆",
            "外圆粗车刀 / 钻头",
            "建立外圆与端面基准，粗车两端挡边和中间滚道，预制中心孔。",
            "两挡边余量与预孔位置",
            "T01",
        ),
        (
            "软爪保护挡边，校正孔轴线",
            "精车刀 / 精镗刀",
            "完成滚道、挡边侧面和内孔，反向复查两侧厚度及总长。",
            "滚道宽度和内孔",
            "T02",
        ),
    ),
    "B-705": (
        (
            "底面与相邻两边定位",
            "面铣刀 / 立铣刀 / 镗刀",
            "分装加工外形与两平面，按中心加工通孔及同轴止口。",
            "止口直径、深度与同心性",
            "T05",
        ),
        (
            "止口找正，底面支承",
            "立铣刀 / 倒角刀",
            "按长边方向加工四个调节槽，逐槽检查端部圆弧和侧壁。",
            "槽总长、槽宽和中心距",
            "T07",
        ),
    ),
    "Y-706": (
        (
            "加工基准面后分装找正",
            "面铣刀 / 镗刀 / 锪钻",
            "加工六面，按两油口中心镗通孔和沉台，清理孔底交线。",
            "油口中心距、沉台尺寸",
            "T05",
        ),
        (
            "底面支承，长边定位",
            "定心钻 / 麻花钻 / 平底锪钻",
            "加工两排连接孔和沉孔，逐孔检查，封堵油口前复核清洁度。",
            "孔距及沉孔深度",
            "T08",
        ),
    ),
    "J-707": (
        (
            "平口钳分装，底板为基准",
            "面铣刀 / 立铣刀",
            "铣基准底面与外形，分区形成双耳和中间开档。复核两耳对称性。",
            "底板厚、耳间距及耳宽",
            "T05",
        ),
        (
            "侧立找正双耳，平放定位底面",
            "镗刀 / 麻花钻",
            "侧向同轴精镗两耳销孔，换向找正底面，钻四个底板安装孔。",
            "销孔尺寸、中心高和孔距",
            "T04",
        ),
    ),
    "P-708": (
        (
            "等高支承，长边为方向基准",
            "面铣刀 / 立铣刀 / 麻花钻",
            "加工托盘基准与外形，复核平面后完成两排安装孔。",
            "板厚和两排孔中心距",
            "T05",
        ),
        (
            "以基准面和孔组定位",
            "立铣刀 / 圆角清根刀",
            "按左右腔分区粗精铣，复核内圆角，逐腔测深并检查底面。",
            "双腔尺寸、深度和内角",
            "T07",
        ),
    ),
}


def listing(p, stage):
    """Only the control envelope can be parsed. Everything after M30 is a comment."""
    tool = OPS[p.code][stage - 1][-1]
    spec = []
    if p.profile and stage == 1 or p.code == "T-704":
        spec.extend(f"OD {d} Z-SPAN {h}" for h, d in p.profile)
        spec.append(f"CENTRAL BORE DIA {p.bore}")
        if p.seal:
            spec.append("FACE GROOVE OD {} ID {} DEPTH {}".format(*p.seal))
    elif stage == 1:
        spec.append("EXTENTS X{} Y{} Z{}".format(*p.box))
        if p.register:
            spec.append(f"BORE DIA {p.bore} REGISTER DIA {p.register[0]} DEPTH {p.register[1]}")
        if p.ports:
            spec.append("PORTS PITCH {} DIA {} CBORE {} DEPTH {}".format(*p.ports))
        if p.fork:
            spec.append("FORK BASE {} OUTER {} GAP {} WIDTH {}".format(*p.fork[:4]))
    elif p.slots:
        spec.append("SLOTS PITCH X{} Y{} OVERALL {} WIDTH {}".format(*p.slots))
    elif p.windows:
        spec.append("POCKETS PITCH {} X{} Y{} R{} DEPTH {}".format(*p.windows))
    elif p.fork:
        spec.append("SIDE BORE DIA {} CENTRE HEIGHT {}".format(*p.fork[4:]))
    if p.centers and stage == (1 if p.windows else 2):
        spec.append(f"{p.holes} THRU DIA {p.drill:g} ORIGIN AT CENTRE")
        for x, y in p.centers:
            spec.append(f"HOLE X{x + 0.0:.3f} Y{y + 0.0:.3f}")
        if p.spot:
            spec.append("COUNTERBORE DIA {} DEPTH {}".format(*p.spot))
    if not spec:
        raise ValueError(p.key)
    lines = [
        "%",
        p.program(stage),
        "(OFFLINE TRAINING - DO NOT RUN ON MACHINE)",
        f"({p.key} REV {p.drawing} ROUTE {p.version} OP{stage}0 {p.stations[stage - 1]})",
        "N0010 M30",
        "(COMMENTED LISTING - NOMINAL GEOMETRY ONLY - MM)",
        "(NO MOTION / NO SPEEDS OR FEEDS / NO OFFSETS)",
        f"(N0020 {tool} - TOOL ID FOR DOCUMENT MATCHING)",
        *[f"(N{i * 10:04d} {instruction})" for i, instruction in enumerate(spec, 3)],
        "(END OF DOCUMENT)",
        "%",
        "",
    ]
    return "\r\n".join(lines).encode("ascii")


def bundle():
    return open_kit(KIT, parts=PARTS, program_listing=listing)
