"""Original STEP envelopes for file retrieval and manufacturing manifest examples only."""

from math import isclose, pi

from OCP.BRep import BRep_Builder
from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.BRepGProp import BRepGProp
from OCP.GProp import GProp_GProps
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPControl import STEPControl_AsIs, STEPControl_Reader, STEPControl_Writer
from OCP.TopoDS import TopoDS_Compound

from ..experience.geometry import ROOT, block, boolean, cylinder
from .library import STOCK, TOOLS, package


def lathe(width, depth):
    # Coordinate frame X along the bed. Separate solids retain their own envelopes.
    yield block(0, 0, 0, width, depth, 680)
    yield block(0, 0, 680, 430, depth, 800)
    yield block(430, depth - 215, 680, width - 430, 215, 880)
    yield cylinder(430, depth * 0.43, 1110, 360, 140, True)
    for offset in (0, 26, -26):
        yield block(570, depth * 0.43 - 18 + offset * 4, 1070, 48, 36, 80)
    yield block(width - 420, 100, 680, 420, depth - 315, 530)
    yield cylinder(width - 510, depth * 0.43, 1110, 125, 90, True)
    yield block(710, 150, 680, 440, depth - 365, 110)
    yield block(785, 210, 790, 290, 320, 195)
    yield cylinder(830, 210, 1075, 180, 180, True)


def mill(width, depth):
    yield block(0, 0, 0, width, depth, 455)
    yield block(width * 0.5 - 320, depth - 490, 455, 640, 490, 1945)
    yield block(width * 0.5 - 258, depth * 0.45 - 250, 1850, 516, depth * 0.55 - 240, 440)
    yield cylinder(width / 2, depth * 0.45, 1600, 300, 250)
    yield cylinder(width / 2, depth * 0.45, 1510, 148, 90)
    yield block(240, 190, 455, width - 480, depth - 720, 170)
    table = block(180, depth * 0.45 - 270, 625, width - 360, 540, 125)
    for i in range(-2, 3):
        table = boolean(table, block(179, depth * 0.45 + i * 100 - 10, 720, width - 358, 20, 32))
    yield table


def vise():
    base = block(-105, -135, 0, 210, 270, 25)
    for x in (-92, 92):
        for y in (-106, 106):
            base = boolean(base, cylinder(x, y, -1, 13, 27))
    yield base
    for x in (-64, 44):
        yield block(x, -112, 25, 20, 224, 18)
    for y in (-108, 66):
        yield block(-80, y, 43, 160, 42, 45)
    yield block(-28, -133, 25, 56, 24, 18)
    yield cylinder(0, -119, 43, 18, 8)


def cutters():
    # One-piece turned blanks for the original shop's fixture/tool specs.
    yield "FC-01", [block(x, 0, 0, 36, 74, 34) for x in (0, 43, 86)]
    yield "FC-02", [cylinder(0, 0, 0, 120, 12), cylinder(0, 0, 12, 42, 42), cylinder(0, 0, 54, 20, 24)]
    yield "FC-03", list(vise())
    yield "TA-01", [block(0, 0, 0, 125, 25, 25), block(110, 3, 25, 14, 14, 5)]
    yield "TA-02", [cylinder(0, 0, 0, 50, 32), cylinder(0, 0, 32, 30, 34), cylinder(0, 0, 66, 40, 48)]
    yield "TA-03", [cylinder(0, 0, 0, 9, 76), cylinder(0, 0, 76, 26, 42), cylinder(0, 0, 118, 38, 50)]


def assembly(parts):
    compound = TopoDS_Compound()
    build = BRep_Builder()
    build.MakeCompound(compound)
    for body in parts:
        build.Add(compound, body)
    return compound


def volume(shape):
    prop = GProp_GProps()
    BRepGProp.VolumeProperties_s(shape, prop)
    return prop.Mass()


def models():
    for p in STOCK:
        dims = [int(x) for x in p.stock.removeprefix("Ø").split(" × ")]
        if len(dims) == 2:
            d, h = dims
            blank = cylinder(0, 0, 0, d, h)
            assert isclose(volume(blank), pi * d * d * h / 4)
        else:
            length, w, h = dims
            blank = block(-length / 2, -w / 2, 0, length, w, h)
            assert isclose(volume(blank), length * w * h)
        yield "RM-" + p.code, blank
    for code, group in cutters():
        yield code, assembly(group)
    for i, (x, y) in enumerate([(2250, 1470), (1880, 1260)], 1):
        yield f"MC-TC-0{i}", assembly(lathe(x, y))
    for i, (x, y) in enumerate([(2140, 2300), (2450, 2620), (1860, 2030)], 1):
        yield f"MC-VMC-0{i}", assembly(mill(x, y))


def publish():
    folder = ROOT / "resources"
    folder.mkdir(parents=True, exist_ok=True)
    payload = {}
    for code, shape in models():
        filename = folder / (code + "-R1.step")
        writer = STEPControl_Writer()
        assert writer.Transfer(shape, STEPControl_AsIs) == IFSelect_RetDone
        assert writer.Write(str(filename)) == IFSelect_RetDone
        reader = STEPControl_Reader()
        assert reader.ReadFile(str(filename)) == IFSelect_RetDone
        assert reader.TransferRoots() > 0
        solid = reader.OneShape()
        assert BRepCheck_Analyzer(solid).IsValid() and volume(solid) > 0
        assert isclose(volume(solid), volume(shape), rel_tol=1e-7)
        payload[code] = filename.read_bytes()
    assert set(payload) == set(TOOLS)
    package(payload)


if __name__ == "__main__":
    publish()
