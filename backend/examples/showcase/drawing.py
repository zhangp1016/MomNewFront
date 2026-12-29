"""A3 drawings. Dimensioned plan and centre section, generated from the solid's parameters."""

from itertools import pairwise
from math import cos, pi, sin

from ..experience.drawings import AXIS, Drawing
from ..experience.paper import ACCENT, BLACK, BLUE, LIGHT, MUTE, NAVY, ROOT, RULE, TEAL, WHITE, Paper


def section_regions(p):
    """Union of material, minus cuts in the XZ plane at Y=0."""
    solids, cuts = [], []

    def pad(group, x, w, z, height):
        group.append((x - w / 2, x + w / 2, z, z + height))

    h = p.height
    if p.profile:
        z = 0
        for depth, d in p.profile:
            pad(solids, 0, d, z, depth)
            z += depth
        if p.pcd:
            for x in (-p.pcd / 2, p.pcd / 2):
                pad(cuts, x, p.drill, 0, p.foot)
                if p.spot:
                    d, depth = p.spot
                    pad(cuts, x, d, p.foot - depth, depth)
    else:
        pad(solids, 0, p.box[0], 0, p.foot)
    if p.bore:
        pad(cuts, 0, p.bore, 0, h)
    if p.seal:
        outer, inner, depth = p.seal
        for sign in (-1, 1):
            pad(cuts, sign * (outer + inner) / 4, (outer - inner) / 2, h - depth, depth)
    if p.register:
        d, depth = p.register
        pad(cuts, 0, d, h - depth, depth)
    if p.ports:
        pitch, dia, seat, depth = p.ports
        for x in (-pitch / 2, pitch / 2):
            pad(cuts, x, dia, 0, h)
            pad(cuts, x, seat, h - depth, depth)
    if p.windows:
        pitch, length, _, _, depth = p.windows
        for x in (-pitch / 2, pitch / 2):
            pad(cuts, x, length, h - depth, depth)
    if p.fork:
        foot, outer, gap, _, d, z = p.fork
        for sign in (-1, 1):
            pad(solids, sign * (outer + gap) / 4, (outer - gap) / 2, foot, h - foot)
        pad(cuts, 0, outer, z - d / 2, d)
    return solids, cuts


def section_cells(p):
    solids, cuts = section_regions(p)
    xs = sorted({x for box in solids + cuts for x in box[:2]})
    zs = sorted({z for box in solids + cuts for z in box[2:]})

    def contains(regions, x1, x2, z1, z2):
        return any(a <= x1 and b >= x2 and c <= z1 and d >= z2 for a, b, c, d in regions)

    for x1, x2 in pairwise(xs):
        for z1, z2 in pairwise(zs):
            if contains(solids, x1, x2, z1, z2) and not contains(cuts, x1, x2, z1, z2):
                yield x1, x2, z1, z2


class Sheet(Drawing):
    def __init__(self, p):
        Paper.__init__(self, ROOT / p.key / (p.key + "-DWG.pdf"), p.title + " · 零件图", 420, 297)
        self.part = p
        self.s = {"H-702": 1.5, "T-704": 1.75}.get(p.code, 1)
        self.w, self.h = (p.diameter, p.diameter) if p.profile else p.box[:2]
        self.x = 131
        self.y = 261 - self.s * self.h / 2
        self.z = 49
        self.rect(10, 9, 400, 279, border=BLACK, width=0.65)
        self.rect(10, 274, 400, 14, fill=NAVY)
        self.txt(16, 279, "星桥精密    /    零件图", 4.6, True, WHITE)
        self.txt(250, 279, f"{p.line}    /    {p.title}", 4.5, True, WHITE, "right")
        self.txt(404, 279, f"{p.key}     ·     01 / 01", 4.2, True, WHITE, "right")
        self.line(259, 9, 259, 274, 0.36, NAVY)
        self.plan()
        self.cut()
        self.info()
        self.end()

    def plan(self):
        p, s, X, Y = self.part, self.s, self.x, self.y
        a, b = self.w * s / 2, self.h * s / 2
        if p.profile:
            for d in sorted(set(d for _, d in p.profile)):
                hidden = d < p.profile[-1][1]
                self.circle(X, Y, d * s / 2, thin=hidden, dash=(3, 1.5) if hidden else None)
            if p.pcd:
                self.circle(X, Y, p.pcd * s / 2, True, AXIS)
                r, theta = p.pcd * s / 2, pi / p.holes
                self.leader(X - r * cos(theta), Y + r * sin(theta), X - a - 7, Y + b - 2, f"PCD Ø{p.pcd}", -1)
            if p.seal:
                for d in p.seal[:2]:
                    self.circle(X, Y, s * d / 2)
                self.leader(
                    X + p.seal[0] * s * 0.4,
                    Y - p.seal[0] * s * 0.3,
                    X + a + 10,
                    Y - b + 10,
                    "环槽深 " + str(p.seal[2]),
                )
            self.hdim(X - a, X + a, Y, Y + b + 6, f"Ø{p.diameter}")
        else:
            self.rect(X - a, Y - b, 2 * a, 2 * b, border=BLACK, width=0.55)
            self.hdim(X - a, X + a, Y + b, Y + b + 6, self.w)
            self.vdim(Y - b, Y + b, X - a, X - a - 13, self.h)
            if p.pitch:
                px, py = (n * s / 2 for n in p.pitch)
                self.hdim(X - px, X + px, Y - py, Y - b - 9, p.pitch[0])
                self.vdim(Y - py, Y + py, X + px, X + a + 15, p.pitch[1])
        if p.bore:
            self.circle(X, Y, p.bore * s / 2)
        if p.register:
            self.circle(X, Y, p.register[0] * s / 2)
        for x, y in p.centers:
            u, v = X + s * x, Y + s * y
            self.circle(u, v, p.drill * s / 2)
            if p.spot:
                self.circle(u, v, p.spot[0] * s / 2)
            self.cross(u, v, (p.spot[0] if p.spot else p.drill) * s / 2 + 2)
        if p.pcd:
            self.leader(
                X + (p.pcd + p.drill) * s / 2, Y, X + a + 8, Y + b - 5, f"{p.holes} × Ø{p.drill:g} 均布"
            )
        if p.ports:
            pitch, d, od, _ = p.ports
            for x in (-pitch / 2, pitch / 2):
                for diameter in (d, od):
                    self.circle(X + x * s, Y, diameter * s / 2)
                self.cross(X + x * s, Y, od * s / 2 + 3)
            self.hdim(X - pitch * s / 2, X + pitch * s / 2, Y - od * s / 2, Y - b - 18, pitch)
        if p.slots or p.windows:
            if p.slots:
                px, py, length, w = p.slots
                ys, r = [-py / 2, py / 2], w / 2
            else:
                px, length, w, r, _ = p.windows
                ys = [0]
            for x in (-px / 2, px / 2):
                for y in ys:
                    self.c.setLineWidth(0.55)
                    self.c.roundRect(
                        X + s * (x - length / 2), Y + s * (y - w / 2), s * length, s * w, r * s, stroke=1
                    )
                    self.cross(X + x * s, Y + y * s, length * s / 2 + 3, w * s / 2 + 2)
            if p.slots:
                self.hdim(X - px * s / 2, X + px * s / 2, Y + ys[0] * s, Y - b - 9, px)
                self.vdim(Y - py * s / 2, Y + py * s / 2, X + px * s / 2, X + a + 15, py)
            else:
                self.hdim(X - px * s / 2, X + px * s / 2, Y - w * s / 2, Y - b - 18, px)
        if p.fork:
            base, outside, gap, width, d, height = p.fork
            for x in (-outside / 2, gap / 2):
                self.rect(
                    X + x * s, Y - width * s / 2, s * (outside - gap) / 2, width * s, border=BLACK, width=0.55
                )
                for y in (-d / 2, d / 2):
                    self.line(
                        X + x * s,
                        Y + y * s,
                        X + (x + (outside - gap) / 2) * s,
                        Y + y * s,
                        0.25,
                        dash=(3, 1.2),
                    )
            self.hdim(X - s * gap / 2, X + s * gap / 2, Y - width * s / 2, Y - b - 18, gap)
        self.cross(X, Y, a + 4, b + 4)
        for x in (X - a - 5, X + a + 5):
            self.arrow(x, Y + 7, x, Y)
            self.txt(x, Y + 8.6, "A", 4, True, anchor="center")

    def cut(self):
        p, X, Y, s = self.part, self.x, self.z, self.s
        a, h = self.w * s / 2, p.height * s
        self.txt(X, Y + h + 9, "A — A", 4.1, True, BLUE, "center")
        # Clip one continuous 45-degree hatch to the entire sectional material.
        self.c.saveState()
        path = self.c.beginPath()
        edges = set()
        for u, v, z, w in section_cells(p):
            path.rect(X + s * u, Y + s * z, s * (v - u), s * (w - z))
            # Interior edges belong to two adjacent cells and cancel.
            edges ^= {(u, z, u, w), (v, z, v, w), (u, z, v, z), (u, w, v, w)}
        self.c.clipPath(path, stroke=0)
        for j in range(int(-a - h) - 1, int(a) + 1, 3):
            self.line(X + j, Y, X + j + h, Y + h, 0.16, MUTE)
        self.c.restoreState()
        for x1, z1, x2, z2 in sorted(edges):
            self.line(X + x1 * s, Y + z1 * s, X + x2 * s, Y + z2 * s, 0.55)
        self.vdim(Y, Y + h, X + a, X + a + 13, p.height)
        if p.bore:
            self.line(X, Y - 1, X, Y + h + 5, 0.22, dash=AXIS)
            self.hdim(X - p.bore * s / 2, X + p.bore * s / 2, Y, Y - 8, f"Ø{p.bore}")
        if p.fork:
            self.line(
                X - p.fork[1] * s / 2 - 5,
                Y + p.fork[5] * s,
                X + p.fork[1] * s / 2 + 5,
                Y + p.fork[5] * s,
                0.23,
                dash=AXIS,
            )
            self.vdim(Y, Y + p.fork[5] * s, X - a, X - a - 10, p.fork[5])
        if p.pcd:
            for x in (X - s * p.pcd / 2, X + s * p.pcd / 2):
                self.line(x, Y - 3, x, Y + p.foot * s + 4, 0.2, dash=AXIS)
        if len(p.profile) > 1:
            self.hdim(
                X - p.profile[-1][1] * s / 2,
                X + p.profile[-1][1] * s / 2,
                Y + h,
                Y + h + 16,
                f"Ø{p.profile[-1][1]}",
            )
        self.line(10, 34, 259, 34, 0.3, NAVY)
        self.txt(16, 26, p.focus, 3.65, True, NAVY)
        self.txt(
            16,
            19,
            "上图为俯视，A—A 为横向中心断面。尺寸表从底面向上编号，对称要素按中心线布置，严禁按图量取尺寸。",
            3.32,
            False,
            MUTE,
        )
        self.txt(
            16, 12, "所有切削面 Ra ≤ 3.2 μm。清除毛刺，保护配合面。未注线性尺寸 ±0.20 mm。", 3.32, False, MUTE
        )

    def info(self):
        p = self.part
        self.image(p, 281, 201, 105)
        self.txt(334, 195, "轴测参考    /    非比例", 3.1, False, MUTE, "center")
        self.rect(264, 181, 141, 10, NAVY)
        for x, title in ((268, "特征与尺寸"), (337, "公称值"), (372, "公差 / mm")):
            self.txt(x, 184.2, title, 3.5, True, WHITE)
        for i, (title, n, t, _) in enumerate(p.features):
            y = 181 - 10.2 * (i + 1)
            if i % 2 == 0:
                self.rect(264, y, 141, 10.2, LIGHT)
            self.txt(268, y + 3.6, title, 3.55, False, NAVY)
            self.txt(337, y + 3.6, f"{n:g}", 3.65, True, NAVY)
            self.txt(372, y + 3.6, f"± {t:.2f}", 3.45, False, TEAL)
        self.line(259, 53, 410, 53, 0.45, NAVY)
        self.txt(265, 44, p.title, 5, True, NAVY)
        self.txt(404, 44, p.ref, 4.4, True, TEAL, "right")
        self.line(259, 39, 410, 39, 0.24, RULE)
        for x, label, val in [
            (265, "材料", p.material),
            (310, "图版", p.drawing),
            (332, "单位", "mm"),
            (352, "比例", {1: "1:1", 1.5: "3:2", 1.75: "7:4"}[self.s]),
            (383, "幅面", "A3"),
        ]:
            self.label(x, 33, label, val, 40)
        self.line(259, 22, 410, 22, 0.24, RULE)
        self.txt(265, 14, "演示样件    /    未经工程签审，禁止投产", 3.45, True, ACCENT)
