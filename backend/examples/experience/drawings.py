"""A3 full-size PDF geometry (2:1). Front views with first-angle side views."""

from math import atan2, cos, pi, sin

from reportlab.lib.colors import HexColor

from .paper import BLACK, ROOT, Paper

AXIS = (9, 1.6, 1.5, 1.6)
HIDDEN = (3.5, 1.5)


class Drawing(Paper):
    def __init__(self, p):
        super().__init__(ROOT / p.key / (p.key + "-DWG.pdf"), p.key + " · " + p.title + " · 零件图", 420, 297)
        self.rect(25, 10, 385, 277, border=BLACK, width=0.7)
        self.txt(31, 281, "星桥精密   /   机械零件图", 3.7, True)
        self.txt(403, 281, f"{p.ref}     {p.drawing} 版     1 / 1", 3.5, True, anchor="right")
        self.title_block(p)

    def title_block(self, p):
        self.rect(230, 10, 180, 34, border=BLACK, width=0.6)
        self.line(287, 10, 287, 44, 0.5)
        self.line(361, 10, 361, 44, 0.5)
        self.line(287, 25, 410, 25, 0.5)
        self.line(230, 18.5, 287, 18.5)
        self.line(230, 27, 287, 27)
        self.line(230, 35.5, 287, 35.5)
        self.line(248, 10, 248, 44)
        self.line(376, 10, 376, 25)
        self.line(391, 10, 391, 25)
        for i, (title, value) in enumerate(
            [
                ("签审", "未签审 · 禁止投产"),
                ("编制", "MiniMOM 教学组"),
                ("材料", p.material),
                ("版本", p.drawing + "  /  " + p.version),
            ]
        ):
            self.txt(239, 13 + i * 8.5, title, 3.3, anchor="center")
            self.txt(251, 13 + i * 8.5, value, 3.3, width=33)
        self.txt(324, 32, p.title, 6.6, True, anchor="center")
        self.txt(324, 15, p.ref, 6, True, anchor="center")
        self.txt(385.5, 36, "星桥精密", 4.9, True, anchor="center")
        self.txt(385.5, 29, "虚构体验工厂", 3.25, anchor="center")
        for x, (label, value) in zip(
            [368.5, 383.5, 400.5], [("比例", "2:1"), ("单位", "mm"), ("幅面", "A3")], strict=True
        ):
            self.txt(x, 20, label, 3, anchor="center")
            self.txt(x, 13.5, value, 3.7, True, anchor="center")
        self.txt(31, 39, "技术要求", 4.2, True)
        self.txt(
            31, 32, "1. 未注线性和角度尺寸公差参照 GB/T 1804-m。去毛刺、锐边倒钝，不得损伤配合表面。", 3.52
        )
        self.txt(
            31,
            25,
            "2. "
            + {
                "Z": "各级外圆在同一轴线上。轴颈表面粗糙度 Ra ≤ 1.6 μm，其余加工面 Ra ≤ 3.2 μm。",
                "T": "内孔贯通，内孔表面粗糙度 Ra ≤ 1.6 μm，其余加工面 Ra ≤ 3.2 μm。",
                "F": f"以中心孔轴线为分度中心，{p.holes} 孔等分，均为通孔。"
                "内孔 Ra ≤ 1.6 μm，其余加工面 Ra ≤ 3.2 μm。",
                "B": "孔组相对于板长、板宽中心线对称布置，同列孔对齐。所有加工面 Ra ≤ 3.2 μm。",
                "D": "通槽沿长度方向贯穿，槽宽居中。孔组关于两中心线对称。所有加工面 Ra ≤ 3.2 μm。",
                "K": "长圆槽贯通，沿长度居中，两端半圆直径等于槽宽。所有加工面 Ra ≤ 3.2 μm。",
            }[p.family],
            3.52,
            width=192,
        )
        change = "B 版孔径由 Ø7 改为 Ø9，孔位不变。" if p.drawing == "B" else "首版教学样件。"
        self.txt(31, 18, "3. " + change + "第一角画法，检验依据见同图号检验卡，严禁按图量取尺寸。", 3.52)

    def circle(self, x, y, r, thin=False, dash=None):
        self.c.saveState()
        self.c.setLineWidth(0.23 if thin else 0.55)
        self.c.setStrokeColor(HexColor(BLACK))
        if dash:
            self.c.setDash(dash)
        self.c.circle(x, y, r, stroke=1, fill=0)
        self.c.restoreState()

    def cross(self, x, y, w, h=None):
        h = w if h is None else h
        self.line(x - w, y, x + w, y, 0.2, dash=AXIS)
        self.line(x, y - h, x, y + h, 0.2, dash=AXIS)

    def tip(self, x, y, angle, length=3.7):
        def delta(a, b):
            return (x + a * cos(angle) - b * sin(angle), y + a * sin(angle) + b * cos(angle))

        self.path([(x, y), delta(length, 0.55), delta(length, -0.55)], fill=BLACK, stroke=False)

    def arrow(self, x, y, X, Y):
        self.line(x, y, X, Y, 0.24)
        self.tip(x, y, atan2(Y - y, X - x))

    def hdim(self, a, b, edge, y, text, other=None):
        for x, z in [(a, edge), (b, edge if other is None else other)]:
            sign = 1 if y > z else -1
            self.line(x, z + sign, x, y + 2 * sign)
        narrow = (b - a) < 24
        self.line(a - (5 if narrow else 0), y, b + (26 if narrow else 0), y)
        self.tip(a, y, pi if narrow else 0)
        self.tip(b, y, 0 if narrow else pi)
        self.txt(b + 5 if narrow else (a + b) / 2, y + 1.55, text, 4, anchor="left" if narrow else "center")

    def vdim(self, a, b, edge, x, text):
        for y in (a, b):
            sign = 1 if x > edge else -1
            self.line(edge + sign, y, x + 2 * sign, y)
        narrow = b - a < 22
        self.line(x, a - (5 if narrow else 0), x, b + (27 if narrow else 0))
        self.tip(x, a, -pi / 2 if narrow else pi / 2)
        self.tip(x, b, pi / 2 if narrow else -pi / 2)
        self.txt(
            x - 1.6,
            b + 5 if narrow else (a + b) / 2,
            text,
            4,
            anchor="left" if narrow else "center",
            angle=90,
        )

    def leader(self, x, y, X, Y, text, side=1):
        self.arrow(x, y, X, Y)
        length = sum(4.2 if ord(t) > 255 else 2.65 for t in text)
        self.line(X, Y, X + side * length, Y)
        self.txt(X + side * 2, Y + 1.7, text, 4, anchor="left" if side == 1 else "right")

    def section(self, x, y, r):
        for i in [-1, 1]:
            row = y + i * (r + 4)
            self.line(x, row, x, row + i * 6, 0.65)
            self.arrow(x, row, x - 10, row)
            self.txt(x - 14, row - 1.65, "A", 4.5, True, anchor="center")

    def turned(self, p):
        y = 161
        x = 155 if p.family == "Z" else 191
        D = p.diameter
        end = x + 2 * p.length
        u = 74 if p.family == "Z" else 91
        for _, d in p.profile:
            self.circle(u, y, d)
        if p.bore:
            self.circle(u, y, p.bore)
            self.section(u, y, D)
            self.txt(x + p.length, 251, "A-A", 5.3, True, anchor="center")
        self.cross(u, y, D + 4)
        self.line(x - 7, y, end + 8, y, 0.22, dash=AXIS)
        for sign in (-1, 1):
            current = x
            path = []
            for length_x, d in p.profile:
                path.extend([(current, y + sign * d), (current + 2 * length_x, y + sign * d)])
                current += 2 * length_x
            if p.bore:
                path.extend([(end, y + sign * p.bore), (x, y + sign * p.bore)])
            self.path(path, closed=bool(p.bore), hatch=bool(p.bore))
        j = x
        if not p.bore:
            for length_x, d in p.profile:
                self.line(j, y - d, j, y + d, 0.55)
                j += 2 * length_x
            self.line(end, y - p.profile[-1][1], end, y + p.profile[-1][1], 0.55)
        j = x
        for i, (length_x, d) in enumerate(p.profile):
            right = j + 2 * length_x
            if i < len(p.profile) - 1:
                self.hdim(j, right, y + d, y + D + 20, f"{length_x}±0.05")
            tolerance = "0.02" if p.family == "Z" else "0.05"
            if i == 0:
                self.vdim(y - d, y + d, x, x - 19, f"Ø{d}±{tolerance}")
            elif i == len(p.profile) - 1:
                self.vdim(y - d, y + d, end, end + (35 if p.bore else 19), f"Ø{d}±{tolerance}")
            else:
                v = j + length_x
                self.line(v, y - d, v, y + d)
                self.tip(v, y - d, pi / 2)
                self.tip(v, y + d, -pi / 2)
                self.txt(v - 1.75, y + 15, f"Ø{d}±{tolerance}", 3.83, angle=90, anchor="center")
            j = right
        if p.bore:
            self.vdim(y - p.bore, y + p.bore, end, end + 16, f"Ø{p.bore}±0.02")
        self.hdim(x, end, y - D, y - D - 19, f"{p.length}±0.10", y - p.profile[-1][1])
        self.txt(40, 71, "右视图", 3.8, True)
        self.txt(
            40,
            64,
            "沿公共轴线观察，小端朝向观察者。" if len(p.profile) > 1 else "沿公共轴线观察，内孔贯通两端。",
            3.3,
        )
        self.txt(188, 71, "车削基准", 3.8, True)
        self.txt(188, 64, "轴线为回转中心，长度尺寸按图示端面及轴肩测量。", 3.3)

    def flange(self, p):
        D = p.diameter
        x, y = 151, 161
        for r in (D, p.bore):
            self.circle(x, y, r)
        self.circle(x, y, p.pcd, True, AXIS)
        self.cross(x, y, D + 5)
        self.section(x, y, D)
        for dx, dy in p.centers:
            a, b = x - 2 * dy, y + 2 * dx
            self.circle(a, b, p.drill)
            if abs(dx * dy) > 0.1:
                self.cross(a, b, p.drill + 3)
            elif abs(dx) < 0.01:
                self.line(a, b - p.drill - 3, a, b + p.drill + 3, 0.2)
            else:
                self.line(a - p.drill - 3, b, a + p.drill + 3, b, 0.2)
        r = p.pcd
        angle = 0 if p.holes == 4 else pi / 6
        self.leader(
            x + r * cos(angle) + p.drill * 0.707,
            y + r * sin(angle) + p.drill * 0.707,
            252,
            205 if p.holes == 4 else 235,
            f"{p.holes} × Ø{p.drill:g}±0.10 通  均布",
        )
        self.leader(x - r * 0.707, y - r * 0.707, 78, 60, f"Ø{p.pcd}±0.10", -1)
        self.txt(34, 260, "首孔沿图面正上方", 3.4)
        self.txt(34, 253, "对应程序 +X，逆时针等分。", 3.4)
        self.txt(x + 2, y - 14, f"{360 // p.holes}° 等分", 3.8)
        a = 315
        b = a + 2 * p.length
        self.txt(289, 273, "A-A", 5.25, True, anchor="center")
        for i in (1, -1):
            for first, last in [(p.bore, p.pcd - p.drill), (p.pcd + p.drill, D)]:
                s = y + i * first
                t = y + i * last
                self.path([(a, s), (a, t), (b, t), (b, s)], hatch=True)
            self.line(a - 4, y + i * p.pcd, b + 4, y + i * p.pcd, 0.2, dash=AXIS)
        self.line(a - 4, y, b + 4, y, 0.2, dash=AXIS)
        self.vdim(y - p.bore, y + p.bore, b, 368, f"Ø{p.bore}±0.02")
        self.vdim(y - D, y + D, b, 390, f"Ø{D}±0.05")
        self.hdim(a, b, y + D, y + D + 8, f"{p.length}±0.10")

    def plate(self, p):
        length_x, w, t = p.box
        x, y = 171, 192 if p.groove else 183
        a, b = x - length_x, x + length_x
        lo, hi = y - w, y + w
        self.rect(a, lo, 2 * length_x, 2 * w, border=BLACK, width=0.56)
        self.cross(x, y, length_x + 5, w + 5)
        self.hdim(a, b, hi, hi + 12, f"{length_x}±0.10")
        self.vdim(lo, hi, b, b + 14, f"{w}±0.10")
        if p.centers:
            dx, dy = p.pitch
            for u, v in p.centers:
                self.circle(x + 2 * u, y + 2 * v, p.drill)
                self.cross(x + 2 * u, y + 2 * v, p.drill + 2.6)
            self.hdim(x - dx, x + dx, y - dy, lo - 12, f"{dx}±0.10")
            self.vdim(y - dy, y + dy, x - dx, a - 10, f"{dy}±0.10")
            self.leader(
                x + dx - p.drill * 0.707,
                y + dy - p.drill * 0.707,
                x + dx - 17,
                y + dy - 16,
                f"{p.holes} × Ø{p.drill:g}±0.10 通",
                -1,
            )
        if p.groove:
            width, dep = p.groove
            for i in (-1, 1):
                self.line(a, y + i * width, b, y + i * width, 0.56)
            self.vdim(y - width, y + width, b, b + 30, f"{width}±0.05")
            s = 349
            r = s + 2 * t
            self.path(
                [
                    (r, lo),
                    (s, lo),
                    (s, hi),
                    (r, hi),
                    (r, y + width),
                    (r - 2 * dep, y + width),
                    (r - 2 * dep, y - width),
                    (r, y - width),
                ]
            )
            self.line(s - 3, y, r + 3, y, 0.22, dash=AXIS)
            for sign in (-1, 1):
                q = y + sign * p.pitch[1]
                self.line(s - 3, q, r + 3, q, 0.2, dash=AXIS)
                for v in (-p.drill, p.drill):
                    self.line(s, q + v, r, q + v, 0.23, dash=HIDDEN)
            self.line(r - 2 * dep, y + width + 1, r - 2 * dep, hi + 14)
            self.line(r, hi + 1, r, hi + 14)
            self.line(r - 2 * dep - 26, hi + 12, r + 4, hi + 12)
            self.tip(r - 2 * dep, hi + 12, pi)
            self.tip(r, hi + 12, 0)
            self.txt(r - 2 * dep - 5, hi + 14, f"{dep}±0.05", 4, anchor="right")
        if p.slot:
            length, width, ys = p.slot
            span = length - width
            for v in ys:
                q = y + 2 * v
                self.c.setLineWidth(0.56)
                self.c.setStrokeColor(HexColor(BLACK))
                self.c.arc(x - span - width, q - width, x - span + width, q + width, 90, 180)
                self.c.arc(x + span - width, q - width, x + span + width, q + width, -90, 180)
                for i in (-1, 1):
                    self.line(x - span, q + i * width, x + span, q + i * width, 0.56)
                    self.line(x + i * span, q - width - 3, x + i * span, q + width + 3, 0.19, dash=AXIS)
                if v:
                    self.line(x - length - 3, q, x + length + 3, q, 0.19, dash=AXIS)
            q = y + 2 * ys[-1]
            if len(ys) > 1:
                self.vdim(y + 2 * ys[0], q, x - length, a - 11, f"{ys[-1] - ys[0]}±0.10")
            self.vdim(q - width, q + width, x + span, x + length + 16, f"{width}±0.05")
            self.hdim(x - length, x + length, y + 2 * ys[0], lo - 12, f"{length}±0.10")
            self.txt(332, 212, "长圆槽", 4.25, True)
            self.txt(332, 204, f"{len(ys)} 处通槽，端部 R{width / 2:g}。", 3.6)
            self.txt(332, 196, "槽组关于板宽中心线对称。" if len(ys) > 1 else "槽中心与板中心重合。", 3.6)
        v = 76 if p.groove else 68 if w > 55 else 87
        # Top projection below front view (first-angle).
        self.rect(a, v - t, 2 * length_x, 2 * t, border=BLACK, width=0.56)
        walls = sorted({u * 2 for u, _ in p.centers})
        for dx in walls:
            self.line(x + dx, v - t - 3, x + dx, v + t + 3, 0.22, dash=AXIS)
            for dy in (-p.drill, p.drill):
                self.line(x + dx + dy, v - t, x + dx + dy, v + t, 0.23, dash=HIDDEN)
        if p.slot:
            for i in (-1, 1):
                self.line(x + i * length, v - t, x + i * length, v + t, 0.23, dash=HIDDEN)
                self.line(x + i * span, v - t - 3, x + i * span, v + t + 3, 0.22, dash=AXIS)
        if p.groove:
            self.line(a, v - t + 2 * p.groove[1], b, v - t + 2 * p.groove[1], 0.23, dash=HIDDEN)
        self.vdim(v - t, v + t, b, b + 14, f"{t}±0.05")
        if p.family == "B":
            self.txt(338, 210, "孔组", 4.35, True)
            self.txt(338, 201, f"{p.holes // 2} 列 × 2 行，矩形布置。", 3.65)
            self.txt(
                338, 192, "各列等距，中心列在对称轴上。" if p.holes == 6 else "孔组中心与板中心重合。", 3.65
            )

    def draw(self, p):
        if p.family == "F":
            self.flange(p)
        elif p.profile:
            self.turned(p)
        else:
            self.plate(p)
        self.end()
