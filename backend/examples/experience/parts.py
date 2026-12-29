"""Original teaching designs. Millimetres, finished dimensions, first-angle drawings."""

from dataclasses import dataclass, replace
from math import cos, pi, sin


@dataclass(frozen=True)
class Part:
    code: str
    title: str
    material: str
    customer: str
    category: str
    stations: tuple
    stock: str
    # Axial segments: length and OD from the left face to the right face.
    profile: tuple = ()
    bore: int = 0
    pcd: int = 0
    holes: int = 0
    drill: float = 0
    box: tuple = ()  # length, width, thickness
    pitch: tuple = ()  # overall hole centre spans
    groove: tuple = ()  # through channel width, depth
    slot: tuple = ()  # capsule overall length, width, list of Y ordinates
    drawing: str = "A"
    state: str = "published"
    process_revision: int = 1

    @property
    def family(self):
        return self.code[0]

    @property
    def ref(self):
        return "HX-" + self.code

    @property
    def key(self):
        return self.ref + "-" + self.drawing

    @property
    def version(self):
        return f"{self.drawing}.{self.process_revision}"

    @property
    def length(self):
        return sum(a for a, _ in self.profile) if self.profile else self.box[0]

    @property
    def diameter(self):
        return self.profile[0][1] if self.profile else 0

    @property
    def centers(self):
        if self.pcd:
            return [
                (
                    round(self.pcd * cos(2 * pi * i / self.holes) / 2, 4),
                    round(self.pcd * sin(2 * pi * i / self.holes) / 2, 4),
                )
                for i in range(self.holes)
            ]
        if self.pitch:
            x, y = self.pitch
            return [
                (u, v)
                for v in (-y / 2, y / 2)
                for u in ([-x / 2, x / 2] if self.holes == 4 else [-x / 2, 0, x / 2])
            ]
        return []

    @property
    def names(self):
        return {
            "Z": ("粗车外圆与台阶", "精车轴颈与端面"),
            "T": ("车外圆与预孔", "精镗内孔与端面"),
            "F": ("车端面、内孔与外圆", "分度钻通孔"),
            "B": ("铣削基准与外形", "钻安装孔系"),
            "D": ("铣削基准与外形", "铣通槽与钻安装孔"),
            "K": ("铣削基准与外形", "铣长圆通槽"),
        }[self.family] + ("终检",)

    def program(self, index):
        # Distinct program IDs across both operations and all drawing revisions.
        return "O" + str(int(self.code[2:]) * 10 + index + (10000 if self.drawing == "B" else 0)).zfill(5)

    @property
    def features(self):
        # (feature, nominal, bilateral tolerance, measurement method)
        cal = "数显卡尺"
        result = []
        if self.profile:
            result.append(("总长", self.length, 0.10, cal))
            for i, (length, d) in enumerate(self.profile, 1):
                result.append((f"外圆 {i} · Ø", d, 0.02 if self.family == "Z" else 0.05, "外径千分尺"))
                if i < len(self.profile):
                    result.append((f"第 {i} 段长度", length, 0.05, "深度千分尺"))
            if self.bore:
                result.append(("内孔 Ø", self.bore, 0.02, "内径量表"))
            if self.pcd:
                result.append(("分度圆 Ø", self.pcd, 0.10, "三坐标测量机"))
        else:
            length_x, w, h = self.box
            result.extend(
                [("总长", length_x, 0.10, cal), ("总宽", w, 0.10, cal), ("板厚", h, 0.05, "外径千分尺")]
            )
        if self.drill:
            result.append((f"通孔 Ø × {self.holes}", self.drill, 0.10, "三坐标测量机"))
        if self.pitch:
            result.extend(
                [
                    ("横向中心跨距", self.pitch[0], 0.10, "三坐标测量机"),
                    ("纵向中心跨距", self.pitch[1], 0.10, "三坐标测量机"),
                ]
            )
        if self.groove:
            result.extend(
                [
                    ("通槽宽", self.groove[0], 0.05, "三坐标测量机"),
                    ("槽深", self.groove[1], 0.05, "深度千分尺"),
                ]
            )
        if self.slot:
            result.extend(
                [
                    ("长圆槽总长", self.slot[0], 0.10, "三坐标测量机"),
                    ("长圆槽宽", self.slot[1], 0.05, "三坐标测量机"),
                ]
            )
            if len(self.slot[2]) > 1:
                result.append(("双槽中心距", self.slot[2][1] - self.slot[2][0], 0.10, "三坐标测量机"))
        return result


TURN1 = ("TC-01", "TC-02", "QC-01")
TURN2 = ("TC-02", "TC-01", "QC-01")
MILL1 = ("VMC-01", "VMC-02", "QC-02")
MILL2 = ("VMC-02", "VMC-03", "QC-02")
A = "北辰传动"
B = "远川流体"
C = "云帆自动化"
D = "青石工装"
PRODUCTS = (
    Part("Z-101", "台阶定位轴", "45 钢", A, "轴类", TURN1, "Ø36 × 78", ((16, 32), (56, 22))),
    Part("Z-102", "双阶传动轴", "45 钢", A, "轴类", TURN2, "Ø45 × 96", ((20, 40), (45, 30), (25, 22))),
    Part("T-201", "导向衬套", "H62 黄铜", C, "套筒类", TURN2, "Ø36 × 42", ((36, 32),), 20),
    Part(
        "T-202",
        "带肩轴套",
        "H62 黄铜",
        C,
        "套筒类",
        TURN1,
        "Ø45 × 38",
        ((8, 40), (24, 30)),
        20,
        state="draft",
    ),
    Part(
        "F-301",
        "四孔连接法兰",
        "45 钢",
        B,
        "法兰类",
        ("TC-01", "VMC-03", "QC-02"),
        "Ø95 × 18",
        ((12, 88),),
        32,
        64,
        4,
        9,
        drawing="B",
    ),
    Part(
        "F-302",
        "六孔过渡法兰",
        "304 不锈钢",
        B,
        "法兰类",
        ("TC-02", "VMC-02", "QC-02"),
        "Ø115 × 22",
        ((16, 110),),
        40,
        82,
        6,
        9,
    ),
    Part(
        "B-401",
        "传感器安装板",
        "6061-T6",
        C,
        "安装板",
        MILL1,
        "116 × 76 × 16",
        holes=4,
        drill=6.6,
        box=(112, 72, 12),
        pitch=(88, 50),
    ),
    Part(
        "B-402",
        "驱动器底板",
        "6061-T6",
        C,
        "安装板",
        MILL2,
        "132 × 84 × 20",
        holes=6,
        drill=9,
        box=(128, 80, 16),
        pitch=(96, 56),
        state="submitted",
    ),
    Part(
        "D-501",
        "槽形定位块",
        "45 钢",
        D,
        "导向块",
        MILL2,
        "100 × 60 × 24",
        holes=4,
        drill=6.6,
        box=(96, 56, 20),
        pitch=(72, 38),
        groove=(16, 6),
    ),
    Part(
        "D-502",
        "导轨支承块",
        "6061-T6",
        D,
        "导向块",
        MILL1,
        "124 × 72 × 28",
        holes=4,
        drill=9,
        box=(120, 68, 24),
        pitch=(88, 46),
        groove=(20, 8),
    ),
    Part(
        "K-601",
        "长圆槽压板",
        "45 钢",
        D,
        "压板类",
        MILL1,
        "116 × 40 × 18",
        box=(112, 36, 14),
        slot=(54, 12, (0,)),
    ),
    Part(
        "K-602",
        "双槽调节板",
        "6061-T6",
        D,
        "压板类",
        MILL2,
        "124 × 76 × 18",
        box=(120, 72, 14),
        slot=(60, 14, (-18, 18)),
    ),
)
PREVIOUS = replace(PRODUCTS[4], drawing="A", drill=7)
PACKS = (*PRODUCTS, PREVIOUS)
