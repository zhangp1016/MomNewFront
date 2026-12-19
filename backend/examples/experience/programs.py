"""Annotated NC reference listings for offline revision and issue/return exercises only.

All blocks are comments after an unconditional program end. They document selected
operations, never a complete setup or a motion-capable machine program.
"""

from math import ceil


def op_id(part, stage):
    return f"{part.key}-OP{stage}0-{part.program(stage)}.nc"


def operation(part, stage):
    """Setup, tooling, route instructions, in-process check, listing scope."""
    if stage == 3:
        return (
            "去毛刺、清洁后恒温，按批号分盘",
            "校准量具，见检验卡",
            "核对材质、图版与流程卡。按检验卡逐项实测，记录件号，隔离不合格品。",
            "核对数量、实测记录及签字后送审",
            "检验卡",
        )
    if part.family == "Z":
        if stage == 1:
            return (
                "夹毛坯左端，右端定 Z0",
                "T01 外圆粗车刀",
                "校正、平右端，分层粗车各阶。留二装夹持段，外径留 0.6，肩面留 0.2。",
                "各阶留量、夹持段与肩距",
                "末次粗车轮廓",
            )
        return (
            "软爪分两次定位，校正轴线",
            "T02 外圆精车刀",
            "先精车右端及各轴颈，调头夹已车段，平左端至总长，精车大外圆并修边。",
            "各外径、分段长度和总长",
            "右端精车轮廓",
        )
    if part.family == "T":
        if stage == 1:
            return (
                "软爪分两次装夹，校正轴线",
                "T01 外圆刀 / T03 钻头",
                f"车端面、外圆及台阶，调头车余段，左端留定长量。中心定位，预钻 Ø{part.bore - 2} 通孔。",
                "外径、预孔及长度余量",
                "预孔钻削",
            )
        return (
            "夹已车外圆，精平端面定 Z0",
            "T04 镗刀 / T02 外圆刀",
            "平端面定总长。复核孔底避空，粗镗后留直径 0.2，精镗通孔。修整孔口。",
            "内径、外径、肩长及总长" if len(part.profile) > 1 else "内径、外径及总长",
            "内孔精镗",
        )
    if part.family == "F" and stage == 1:
        return (
            "软爪分两次定位，端面定 Z0",
            "T01 外圆刀 / T04 镗刀",
            "平端面，粗精车外圆，钻预孔、粗镗并留直径 0.2，精镗通孔。调头平背面至厚度。",
            "内径、外径、厚度及端面",
            "内孔精镗",
        )
    if stage == 1:
        return (
            "平口钳垫等高块，六面分装",
            "T05 面铣刀 Ø50 / T06 立铣刀",
            "粗铣基准面，翻面平行铣至厚度，再以相邻两边为基准分装精铣四侧至成品尺寸。",
            "长、宽、厚及表面质量",
            "末次面铣刀路",
        )
    if part.family == "K":
        return (
            "垫板避空，以顶面中心为原点",
            f"T07 键槽铣刀 Ø{part.slot[1]}",
            "检查切出空间，在槽端分层下刀，沿两圆心连线铣通各槽。复测端部圆弧并清理背面。",
            "槽宽、全长、对称位置及毛刺",
            "长圆槽分层轨迹",
        )
    if part.family == "D":
        return (
            "垫板避空，以顶面中心为原点",
            f"T07 Ø{part.groove[0]} / T08 Ø{part.drill:g}",
            "沿 X 向分层铣通槽至深度，复测槽宽。定位点钻，按孔距钻安装孔，背面去毛刺。",
            "槽宽、深度、孔径和两向孔距",
            "通槽与孔组",
        )
    if part.family == "F":
        return (
            "芯轴定位压紧，孔底避空",
            f"T09 定心钻 / T08 Ø{part.drill:g}",
            f"找正内孔中心，顶面定 Z0。首孔沿 +X，点钻，按 Ø{part.pcd} 分度圆等分钻透，修整两面孔口。",
            f"{part.holes} 孔孔径、分度圆与等分角",
            "分度孔组",
        )
    return (
        "垫板避空，以顶面中心为原点",
        f"T09 定心钻 / T08 Ø{part.drill:g}",
        "找正两侧，按横纵跨距对称布孔。定位点钻，钻透安装孔，翻面清理毛刺。",
        "孔径、孔距与边距",
        "安装孔组",
    )


def turning(part, stage):
    yield "G21 G18 G40 G80 G99"
    yield "G54"
    if part.family == "Z":
        rough = stage == 1
        yield "T0101" if rough else "T0202"
        yield "G97 S650 M03" if rough else "G97 S960 M03"
        yield f"G00 X{part.diameter + 5}. Z3."
        yield "M08"
        z = 0
        for i, (length, d) in enumerate(reversed(part.profile)):
            x = d + (0.6 if rough else 0)
            if i == 0:
                yield f"G01 X{x:.3f} F{0.2 if rough else 0.1:.2f}"
            else:
                yield f"G01 X{x:.3f}"
            if i == len(part.profile) - 1:
                # Stop on the shoulder. Opposite end & chucking allowance need a second setup.
                break
            z += length
            yield f"G01 Z{-z + (0.2 if rough else 0):.3f}"
        yield f"G00 X{part.diameter + 6}."
        yield "G00 Z5."
    elif part.family == "T" and stage == 1:
        yield "T0303"
        yield "G97 S600 M03"
        yield "G00 X0. Z4."
        yield "M08"
        yield f"G01 Z-{part.length + 8}. F0.10"
        yield "G00 Z5."
    else:
        yield "T0404"
        yield "G97 S540 M03"
        yield f"G00 X{part.bore - 1}. Z4."
        yield "M08"
        yield f"G01 X{part.bore}. F0.08"
        yield f"G01 Z-{part.length + 1}."
        yield f"G01 X{part.bore - 1}."
        yield "G00 Z5."


def milling(part, stage):
    yield "G21 G17 G40 G49 G80 G90 G94"
    yield "G54"
    if stage == 1:
        length_x, w, _ = part.box
        yield "T05 M06"
        yield "S950 M03"
        x = length_x / 2 + 30
        count = ceil(w / 30)
        for i in range(count):
            y = (i + 0.5) * w / count - w / 2
            yield f"G00 X{-x:.3f} Y{y:.3f}"
            if i == 0:
                yield "G43 H05 Z30."
                yield "M08"
            yield "G00 Z3."
            yield "G01 Z0. F90."
            yield f"G01 X{x:.3f} F220."
            yield "G00 Z30."
        yield "G49"
        return
    if part.slot or part.groove:
        yield "T07 M06"
        yield "S1400 M03"
        if part.slot:
            length, width, ys = part.slot
            x = (length - width) / 2
            depth = part.box[2] + 1
        else:
            x = (part.length + part.groove[0]) / 2 + 4
            ys = (0,)
            depth = part.groove[1]
        yield f"G00 X{-x:.3f} Y{ys[0]:.3f}"
        yield "G43 H07 Z30."
        yield "M08"
        for y in ys:
            for d in range(2, depth + 2, 2):
                yield f"G00 X{-x:.3f} Y{y:.3f}"
                yield "G00 Z3."
                yield f"G01 Z-{min(d, depth)}. F48."
                yield f"G01 X{x:.3f} F115."
                yield "G00 Z30."
        if part.drill:
            yield "M09"
            yield "M05"
        yield "G49"
    if part.drill:
        yield "T08 M06"
        yield "S820 M03"
        (x, y), *rest = part.centers
        yield f"G00 X{x:.3f} Y{y:.3f}"
        yield "G43 H08 Z30."
        yield "M08"
        depth = part.box[2] if part.box else part.length
        yield f"G98 G81 X{x:.3f} Y{y:.3f} Z-{depth + 4}. R3. F78."
        for x, y in rest:
            yield f"X{x:.3f} Y{y:.3f}"
        yield "G80"
        yield "G00 Z30."
        yield "G49"


def listing(part, stage):
    lathe = bool(part.profile and (part.family != "F" or stage == 1))
    lines = [
        "%",
        part.program(stage),
        "(OFFLINE TRAINING - DO NOT RUN ON MACHINE)",
        f"({part.key} REV {part.drawing} ROUTE {part.version} OP{stage}0 {part.stations[stage - 1]})",
        "N0010 M30",
        "(COMMENTED LISTING - PARTIAL SETUP - UNPROVEN)",
        "(TOOLING SPEEDS OFFSETS CLAMPING AND CLEARANCE NOT VERIFIED)",
        "(MM G54 X DIAMETER Z0 AT FRONT FACE -Z INTO PART)"
        if lathe
        else "(MM G54 XY AT CENTRE Z0 AT FINISHED TOP THROUGH CLEARANCE REQUIRED)",
    ]
    if lathe and part.family == "Z":
        lines.append("(PRIOR STOCK REMOVAL ASSUMED - OPPOSITE END IN SECOND SETUP)")
    if lathe and part.family != "Z" and not (part.family == "T" and stage == 1):
        lines.append("(PREBORED TO FINISHED DIAMETER MINUS 0.2 MM)")
    if stage == 2 and part.centers:
        lines.append(f"(SPOT DRILLED - {part.holes} THRU DIA {part.drill:g})")
    blocks = turning(part, stage) if lathe else milling(part, stage)
    for seq, block in enumerate([*blocks, "M09", "M05", "M30"], 2):
        lines.append(f"(N{seq * 10:04d} {block})")
    return ("\r\n".join([*lines, "%", ""])).encode("ascii")
