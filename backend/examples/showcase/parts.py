"""Fictional production families. All coordinates in mm from the centre of the base."""

from dataclasses import dataclass, replace
from math import cos, pi, sin

from ..experience.parts import Part

CAL = "数显卡尺"
MIC = "外径千分尺"
CMM = "三坐标测量机"
DEP = "深度千分尺"
BOR = "内径量表"


@dataclass(frozen=True)
class Design(Part):
    line: str = ""
    steps: tuple = ()
    # Circular features on the top face. The flange holes start at base plate height.
    spot: tuple = ()  # counterbore diameter, depth on bolt holes
    seal: tuple = ()  # annular groove outer diameter, inner diameter, depth
    register: tuple = ()  # relief diameter, depth around the central bore
    ports: tuple = ()  # two through bores on X: pitch, bore, recess diameter, depth
    windows: tuple = ()  # centres on X, pocket length, width, fillet radius, depth
    fork: tuple = ()  # foot thickness, outside span, inside span, ear width, bore, height
    slots: tuple = ()  # four through slots: pitch X, pitch Y, overall length, diameter
    focus: str = ""
    handling: str = ""

    @property
    def key(self):
        suffix = "" if self.process_revision == 1 else f"-R{self.process_revision}"
        return super().key + suffix

    @property
    def names(self):
        return (*self.steps, "终检")

    @property
    def height(self):
        return self.length if self.profile else self.box[2]

    @property
    def foot(self):
        if self.profile:
            return self.profile[0][0]
        return self.fork[0] if self.fork else self.height

    @property
    def centers(self):
        if self.pcd:
            return [
                (self.pcd * cos(2 * pi * i / self.holes) / 2, self.pcd * sin(2 * pi * i / self.holes) / 2)
                for i in range(self.holes)
            ]
        return super().centers

    @property
    def features(self):
        dims = []
        if self.profile:
            dims.append(("总高", self.height, 0.05, CAL))
            for i, (h, od) in enumerate(self.profile, 1):
                dims.append((f"外圆 {i} · Ø", od, 0.05, MIC))
                if i < len(self.profile):
                    dims.append((f"第 {i} 段轴向长", h, 0.05, DEP))
        else:
            length, w, h = self.box
            dims.extend([("总长", length, 0.10, CAL), ("总宽", w, 0.10, CAL), ("总高", h, 0.05, MIC)])
        if self.bore:
            dims.append(("中心通孔 Ø", self.bore, 0.02, BOR))
        if self.pcd:
            dims.append(("分度圆 Ø", self.pcd, 0.10, CMM))
        if self.pitch:
            dims.extend([("横向孔距", self.pitch[0], 0.10, CMM), ("纵向孔距", self.pitch[1], 0.10, CMM)])
        if self.drill:
            dims.append((f"通孔 Ø × {self.holes}", self.drill, 0.10, CMM))
        if self.spot:
            d, depth = self.spot
            dims.extend([("沉孔 Ø", d, 0.10, CMM), ("沉孔深", depth, 0.05, DEP)])
        if self.seal:
            od, inside, depth = self.seal
            dims.extend(
                [
                    ("环槽外径 Ø", od, 0.05, CMM),
                    ("环槽内径 Ø", inside, 0.05, CMM),
                    ("环槽深", depth, 0.05, DEP),
                ]
            )
        if self.register:
            d, depth = self.register
            dims.extend([("止口 Ø", d, 0.03, BOR), ("止口深", depth, 0.05, DEP)])
        if self.ports:
            pitch, d, od, depth = self.ports
            dims.extend(
                [
                    ("油口中心距", pitch, 0.05, CMM),
                    ("油口 Ø", d, 0.05, BOR),
                    ("油口沉台 Ø", od, 0.05, CMM),
                    ("沉台深", depth, 0.05, DEP),
                ]
            )
        if self.windows:
            pitch, length, w, r, depth = self.windows
            dims.extend(
                [
                    ("型腔中心距", pitch, 0.10, CMM),
                    ("腔长", length, 0.05, CMM),
                    ("腔宽", w, 0.05, CMM),
                    ("内角 R", r, 0.10, CMM),
                    ("腔深", depth, 0.05, DEP),
                ]
            )
        if self.fork:
            base, outside, gap, width, d, z = self.fork
            dims.extend(
                [
                    ("底板厚", base, 0.05, MIC),
                    ("耳外跨", outside, 0.05, CAL),
                    ("耳内距", gap, 0.05, CMM),
                    ("耳宽", width, 0.05, CAL),
                    ("销孔 Ø", d, 0.02, BOR),
                    ("孔中心高", z, 0.05, CMM),
                ]
            )
        if self.slots:
            x, y, length, d = self.slots
            dims.extend(
                [
                    ("横向槽距", x, 0.10, CMM),
                    ("纵向槽距", y, 0.10, CMM),
                    ("槽总长", length, 0.10, CMM),
                    ("长圆槽宽", d, 0.05, CMM),
                ]
            )
        return dims


# Turned components are defined in order from the bottom face. For parts needing
# machining in both workshops, the second operation is at a machining centre.
PARTS = (
    Design(
        "H-701",
        "回转台法兰轴承座",
        "45 钢",
        "岚川智造",
        "轴承座",
        ("TC-01", "VMC-03", "QC-02"),
        "Ø140 × 54",
        profile=((16, 132), (26, 76), (8, 62)),
        bore=42,
        pcd=104,
        holes=6,
        drill=9,
        spot=(15, 7),
        line="回转工作台",
        steps=("车轴承孔与阶梯外圆", "钻安装孔与锪沉孔"),
        focus="内孔与止口同轴，六处沉孔从法兰凸台侧加工。",
        handling="内孔加防锈保护，按回转台总成批号配套发运。",
    ),
    Design(
        "H-702",
        "四孔法兰导向铜套",
        "H62 黄铜",
        "岚川智造",
        "轴套",
        ("TC-02", "VMC-03", "QC-02"),
        "Ø90 × 46",
        profile=((10, 84), (30, 42)),
        bore=28,
        pcd=64,
        holes=4,
        drill=6.6,
        line="回转工作台",
        steps=("车法兰与导向内孔", "分度钻法兰安装孔"),
        focus="孔口不得有卷边，四个安装孔相对于内孔等分。",
        handling="导向内孔清洁后分格包装，黄铜表面避免磕碰。",
    ),
    Design(
        "E-703",
        "泵体密封端盖",
        "304 不锈钢",
        "远川流体",
        "端盖",
        ("TC-01", "VMC-02", "QC-02"),
        "Ø136 × 26",
        profile=((20, 128),),
        bore=48,
        pcd=108,
        holes=8,
        drill=7,
        seal=(88, 76, 3),
        line="计量泵组",
        steps=("车密封面与环形槽", "钻端盖分度孔"),
        focus="密封槽与内孔同心，槽底连续，端面不得有径向划痕。",
        handling="单件隔离密封面，出厂检验记录随箱。",
    ),
    Design(
        "T-704",
        "输送线双挡边滚轮",
        "45 钢",
        "澄岳输送",
        "齿轮与传动件",
        ("TC-02", "TC-01", "QC-01"),
        "Ø68 × 46",
        profile=((5, 62), (30, 44), (5, 62)),
        bore=18,
        line="移载输送线",
        steps=("粗车挡边与预孔", "精车滚道与内孔"),
        focus="两挡边等厚，滚道与中心孔同轴。检查端面毛刺。",
        handling="同批滚轮分盘码放，按输送段标记包装。",
    ),
    Design(
        "B-705",
        "伺服电机调节座",
        "6061-T6",
        "澄岳输送",
        "安装板",
        ("VMC-01", "VMC-03", "QC-02"),
        "178 × 116 × 24",
        box=(172, 110, 18),
        bore=62,
        register=(80, 6),
        slots=(124, 72, 30, 11),
        line="移载输送线",
        steps=("铣基准与定位止口", "精铣四处调节槽"),
        focus="止口与中心孔同轴，四槽沿长边布置，槽端半圆。",
        handling="止口面加防护垫，按输送段与滚轮齐套。",
    ),
    Design(
        "Y-706",
        "双油口过渡阀块",
        "45 钢",
        "远川流体",
        "液压阀块",
        ("VMC-02", "VMC-03", "QC-02"),
        "142 × 90 × 44",
        box=(136, 84, 38),
        holes=6,
        drill=9,
        pitch=(104, 60),
        spot=(15, 9),
        ports=(54, 16, 32, 4),
        line="计量泵组",
        steps=("铣六面与双油口", "钻锪连接孔组"),
        focus="两油口位于横向中心线上，油口与沉台分别同心。",
        handling="清理内孔，用防尘塞保护油口，装箱前复核。",
    ),
    Design(
        "J-707",
        "摆臂双耳铰接座",
        "45 钢",
        "青石工装",
        "支架",
        ("VMC-01", "VMC-02", "QC-02"),
        "126 × 86 × 78",
        box=(120, 80, 72),
        holes=4,
        drill=11,
        pitch=(96, 54),
        fork=(16, 64, 36, 48, 22, 50),
        line="摆臂夹具",
        steps=("铣底板与双耳轮廓", "侧镗销孔与钻底孔"),
        focus="双耳关于底板中心对称，两个销孔共轴，轴线平行于长边。",
        handling="成对配套，销孔涂防锈油，记录配对号。",
    ),
    Design(
        "P-708",
        "双工位定位托盘",
        "6061-T6",
        "青石工装",
        "模具板",
        ("VMC-02", "VMC-01", "QC-02"),
        "198 × 126 × 30",
        box=(192, 120, 24),
        holes=6,
        drill=9,
        pitch=(164, 96),
        windows=(90, 70, 70, 8, 12),
        line="摆臂夹具",
        steps=("精铣托盘基准与孔组", "铣双定位腔与清角"),
        focus="两定位腔中心在同一横向中心线上，四角等圆。",
        handling="保护两处定位腔底面，附两腔分项检验记录。",
    ),
)
BY_CODE = {p.code: p for p in PARTS}

# An incoming customer drawing is not the active drawing. An internal control
# plan revision cannot silently replace the signed release on an existing lot.
INCOMING = replace(
    BY_CODE["B-705"],
    drawing="B",
    slots=(124, 72, 30, 13),
    focus="B 版将四处调节槽宽度由 11 改为 13。止口、槽总长与中心距不变。",
)
SIGNOFF = replace(
    BY_CODE["P-708"],
    process_revision=2,
    state="submitted",
    handling="两腔深度加严抽录三件，随托盘附实测记录。",
)
