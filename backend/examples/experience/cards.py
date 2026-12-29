"""Process route, step instructions and single-piece inspection records."""

from .paper import ACCENT, BLUE, LIGHT, MUTE, NAVY, ROOT, RULE, TEAL, WHITE, Paper
from .programs import op_id, operation


class Card(Paper):
    def __init__(self, p, kind, title):
        super().__init__(ROOT / p.key / f"{p.key}-{kind}.pdf", p.key + " · " + title)
        self.rect(11, 197, 1.5, 5, TEAL)
        self.txt(15, 198, "星桥精密   /   教学样件", 3.75, True, TEAL)
        self.txt(286, 198, f"{kind}     /     {p.key}     /     1  OF  1", 3.2, True, BLUE, "right")
        self.txt(11, 184, title, 7, True, NAVY)
        self.txt(286, 185, p.title + "   ·   " + p.code, 5.3, True, NAVY, "right")
        self.line(11, 179, 286, 179, 0.54, NAVY)
        for x, w, t, v in [
            (11, 39, "零件图号", p.ref),
            (56, 36, "图版  /  工艺版", f"{p.drawing}    /    {p.version}"),
            (96, 39, "材料", p.material),
            (139, 55, "毛坯  /  mm", p.stock),
            (201, 81, "委托单位  /  教学代号", p.customer),
        ]:
            self.label(x, 172, t, v, w)
        self.line(11, 161, 286, 161, 0.24, RULE)
        self.line(11, 16, 286, 16, 0.28, RULE)
        self.txt(
            11, 9, "仅供离线流程体验  /  未经工程签审  /  禁止投产或将样例程序用于机床", 3.15, True, ACCENT
        )
        self.txt(286, 9, "MiniMOM    ·    星桥精密    /    技术准备组", 3.15, False, MUTE, "right")

    def record(self, labels):
        for i, h in enumerate(labels):
            w = 275 / len(labels)
            x = 11 + i * w
            self.txt(x, 23.5, h, 3.3, True, NAVY)
            self.line(x + len(h) * 3.5 + 4, 22, x + w - 5, 22, 0.25, MUTE)

    def table(self, top, widths, headers, rows, row=12):
        assert sum(widths) == 275
        y = top - 10
        self.rect(11, y, 275, 10, NAVY)
        bottom = y - row * len(rows)
        for i, values in enumerate(rows):
            if i % 2 == 1:
                self.rect(11, y - row * (i + 1), 275, row, LIGHT)
            x = 11
            for col, (w, data) in enumerate(zip(widths, values, strict=True)):
                values2 = data if isinstance(data, tuple) else (data,)
                for j, value in enumerate(values2):
                    self.txt(
                        x + 3,
                        y - row * (i + 0.5) + (len(values2) - 1) * 2.8 - j * 5.6 - 1.15,
                        value,
                        3.42 if j == 0 else 3.02,
                        col == 0 or (len(values2) > 1 and j == 0),
                        TEAL if col == 0 else NAVY if j == 0 else MUTE,
                        width=w - 5.5,
                    )
                x += w
        self.rect(11, bottom, 275, y - bottom, border=RULE, width=0.24)
        for i in range(1, len(rows)):
            self.line(11, y - row * i, 286, y - row * i, 0.18, RULE)
        x = 11
        for w, h in zip(widths, headers, strict=True):
            self.txt(x + 3, y + 3.4, h, 3.32, True, WHITE)
            if x > 11:
                self.line(x, y, x, bottom, 0.2, RULE)
            x += w


def route(p):
    c = Card(p, "RT", "机械加工工艺过程卡")
    c.image(p, 11, 111, 69)
    c.label(88, 152, "工艺路线", "   /   ".join(f"{i}0  {v}" for i, v in enumerate(p.names, 1)), 190)
    c.txt(88, 136, "流转要求", 3.2, True, TEAL)
    change = (
        "车削完工后按批转入铣削车间，接收方清点实收数量，差异未确认不得混批。"
        if p.pcd
        else "每序自检并记录批次，交接核对数量与图版，合格、返工和报废件分开标识。"
    )
    c.txt(88, 130, change, 3.46, colour=NAVY)
    c.txt(88, 122, "资料核对", 3.2, True, TEAL)
    c.txt(
        88, 116, "按图号与图版核对零件图、工序卡、程序清单和检验卡。首件确认后再继续本批。", 3.46, colour=NAVY
    )
    rows = []
    for stage in range(1, 4):
        setup, tools, _, check, scope = operation(p, stage)
        name = p.names[stage - 1]
        station = p.stations[stage - 1]
        unit = {"TC": "数控车床", "QC": "检验台", "VMC": "立式加工中心"}[station.split("-")[0]]
        unit = {"VMC-03": "钻铣加工中心", "VMC-05": "龙门加工中心", "VMC-06": "高速立式加工中心"}.get(
            station, unit
        )
        rows.append(
            (
                f"{stage}0",
                (name, station + "  ·  " + unit),
                (setup, tools),
                (check, "首件、换刀后复查" if stage != 3 else "逐件检查与记录"),
                (p.program(stage) if stage != 3 else "QC", scope),
            )
        )
    c.table(
        106,
        [17, 52, 82, 75, 49],
        ["工序", "工序名称 / 工位", "定位装夹 / 工艺装备", "自检与送检", "程序号 / 范围"],
        rows,
        17.8,
    )
    c.txt(
        11,
        34,
        "工件单位    件        ·        毛坯用量    1 件 / 件        ·        母版    "
        + p.ref
        + "        ·        更改后保留原批次引用，按评审结论执行。",
        3.23,
        colour=MUTE,
    )
    c.record(["工艺编制", "技术复核", "批准", "日期"])
    c.end()


def reference(p, stage):
    if p.profile and (p.family != "F" or stage == 1):
        if p.family == "Z":
            control = (
                "粗车轮廓直径留 0.60、台阶端面留 0.20，夹持段换向后完成。"
                if stage == 1
                else "从右向左按轴颈轮廓精车。总长由调头后的第二端面保证。"
            )
        elif p.family == "T" and stage == 1:
            control = f"分次车削外形。预孔 Ø{p.bore - 2}，成品内孔 Ø{p.bore}，保留后续镗削余量。"
        else:
            control = f"内径目标 Ø{p.bore}±0.02。粗镗后预留直径 0.20。孔底、软爪与主轴孔需避空。"
        return (
            "G54   /   X 为直径，Z0 为本序右端面，向工件内为 -Z。",
            control,
            "成品轮廓（自左向右，直径 × 段长）",
            "   /   ".join(f"Ø{d} × {length_x}" for length_x, d in p.profile)
            + f"    ·    总长 {p.length} mm",
        )
    frame = "G54   /   顶面中心 X0 Y0，成品上表面 Z0，向下为 -Z。"
    if stage == 1:
        return (
            frame,
            "核对装夹高度与基准面，分别精铣长、宽、厚。程序仅列最后一次面铣。",
            "外形目标（长 × 宽 × 厚）",
            f"{p.box[0]}±0.10   ×   {p.box[1]}±0.10   ×   {p.box[2]}±0.05 mm",
        )
    if p.slot:
        length, width, ys = p.slot
        x = (length - width) / 2
        return (
            frame,
            f"槽长 {length}，槽宽 {width}，端部 R{width / 2:g}。沿两端圆心连线分层加工，检查底部避让。",
            "各槽圆心轨迹（X 起止，Y）",
            "     /     ".join(f"X {-x:g} 至 {x:g}，Y {y:g}" for y in ys),
        )
    note = f"先铣宽 {p.groove[0]}、深 {p.groove[1]} 的通槽，再钻孔。 " if p.groove else ""
    if p.pcd:
        note += f"分度圆 Ø{p.pcd}，间隔 {360 // p.holes}°，+X 为图面正上方。"
    note += f"{p.holes} × Ø{p.drill:g} 通孔，复核垫板避空。"
    return (
        frame,
        note,
        "孔心坐标（X，Y），单位 mm",
        "    ".join(f"({x:.3f}, {y:.3f})" for x, y in p.centers),
    )


def step_card(p, stage):
    op = f"OP{stage}0"
    c = Card(p, op, "机械加工工序卡   /   " + op)
    setup, tools, steps, check, scope = operation(p, stage)
    frame, control, reference_label, data = reference(p, stage)
    c.image(p, 209, 105, 77)
    c.txt(11, 150, p.stations[stage - 1] + "    /    " + p.names[stage - 1], 5.5, True, BLUE)
    c.label(11, 139, "定位装夹", setup, 96)
    c.label(110, 139, "主要刀具", tools, 94)
    c.label(11, 122, "坐标约定", frame, 190)
    c.table(
        100,
        [17, 39, 151, 68],
        ["步号", "工步", "操作内容与工艺要求", "核查要点"],
        [
            (
                "01",
                "装夹与找正",
                "核对图版和工位。找正基准，复核夹紧、刀具和测量工具。",
                "检查装夹与运动空间",
            ),
            ("02", scope, steps, check),
            (
                "03",
                "自检与转序",
                "去毛刺、清洁。首件送检，记录实测结果，隔离异常并登记转序数量。",
                "留存首件记录和批号",
            ),
        ],
        11.4,
    )
    c.txt(11, 49, reference_label, 3.1, True, TEAL)
    c.txt(11, 43, data, 3.55, True, NAVY, width=270)
    c.txt(11, 35, control, 3.34, colour=BLUE, width=158)
    c.txt(286, 35, op_id(p, stage) + "   /   注释清单", 3.09, True, ACCENT, "right", 105)
    c.record(["批次", "操作人", "首件确认", "日期"])
    c.end()


def inspection(p):
    c = Card(p, "QC", "成品检验记录卡")
    c.txt(
        11,
        151,
        f"终检    /    {p.stations[2]}     ·     单件记录     ·     单位 mm     ·     逐件核检",
        3.6,
        True,
        TEAL,
    )
    c.txt(286, 151, "批号  __________      件号  ______      环境温度  ______ °C", 3.3, False, NAVY, "right")
    rows = []
    for i, (title, nominal, tol, tool) in enumerate(p.features, 1):
        sign = -1 if i % 2 else 1
        reading = nominal + sign * tol * 0.2
        rows.append(
            (
                f"{i:02}",
                title,
                f"{nominal:.2f} ± {tol:.2f}",
                f"{nominal - tol:.2f}",
                f"{nominal + tol:.2f}",
                tool,
                f"{reading:.3f}",
                "",
                "",
            )
        )
    c.table(
        144,
        [15, 42, 35, 22, 22, 42, 35, 38, 24],
        ["项次", "检验项目", "基本尺寸与公差", "下限", "上限", "建议量具", "示例值 *", "实测 / 编号", "判定"],
        rows,
        min(14, 79 / len(rows)),
    )
    c.txt(
        11,
        48,
        "* 示例值为合成读数。多孔、双槽等重复要素须逐一记录，空间不足另附记录。"
        "按图复核孔位、槽位或轴肩方向。",
        3.18,
        False,
        MUTE,
    )
    c.txt(
        11,
        41,
        "外观与表面    无毛刺、磕碰和裂纹。按零件图用粗糙度仪核对 Ra，"
        "记录量具编号和有效期。超差件单独标记，提交处置。",
        3.18,
        False,
        NAVY,
    )
    c.txt(
        11,
        34,
        "补充记录    _____________________________________________________"
        "      结论    ____________      不合格单号    ______________",
        3.26,
        False,
        NAVY,
    )
    c.record(["检验员", "复核人", "批准放行", "日期"])
    c.end()
