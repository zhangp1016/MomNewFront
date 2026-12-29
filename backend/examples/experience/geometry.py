"""Create exact millimetre solids and verify the volume after STEP round trip."""

import math
import os
from pathlib import Path

from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut, BRepAlgoAPI_Fuse
from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.BRepGProp import BRepGProp
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox, BRepPrimAPI_MakeCylinder
from OCP.gp import gp_Ax2, gp_Dir, gp_Pnt
from OCP.GProp import GProp_GProps
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPControl import STEPControl_AsIs, STEPControl_Reader, STEPControl_Writer
from OCP.StlAPI import StlAPI_Writer

from .parts import PACKS

ROOT = Path(os.environ["MM_ART"])


def block(x, y, z, length_x, w, h):
    return BRepPrimAPI_MakeBox(gp_Pnt(x, y, z), length_x, w, h).Shape()


def cylinder(x, y, z, d, h, shaft=False):
    axis = gp_Ax2(gp_Pnt(x, y, z), gp_Dir(1, 0, 0) if shaft else gp_Dir(0, 0, 1))
    return BRepPrimAPI_MakeCylinder(axis, d / 2, h).Shape()


def boolean(base, tool, subtract=True):
    result = (BRepAlgoAPI_Cut if subtract else BRepAlgoAPI_Fuse)(base, tool)
    result.SimplifyResult()
    assert result.IsDone()
    return result.Shape()


def solid(p):
    if p.profile:
        shape = None
        start = 0
        axial = p.family == "Z"
        h = p.length
        volume = 0
        for length, d in p.profile:
            # The shoulder of a flanged bush rests on the table in the catalogue view.
            step = cylinder(
                start - h / 2 if axial else 0, 0, p.diameter / 2 if axial else start, d, length, axial
            )
            shape = step if shape is None else boolean(shape, step, False)
            volume += math.pi * (d / 2) ** 2 * length
            start += length
        if p.bore:
            shape = boolean(shape, cylinder(0, 0, -1, p.bore, h + 2))
            volume -= math.pi * (p.bore / 2) ** 2 * h
    else:
        length_x, w, h = p.box
        shape = block(-length_x / 2, -w / 2, 0, length_x, w, h)
        volume = length_x * w * h
        if p.groove:
            width, depth = p.groove
            shape = boolean(
                shape, block(-length_x / 2 - 1, -width / 2, h - depth, length_x + 2, width, depth + 1)
            )
            volume -= length_x * width * depth
        if p.slot:
            length, width, ys = p.slot
            span = length - width
            for y in ys:
                tool = block(-span / 2, y - width / 2, -1, span, width, h + 2)
                for x in (-span / 2, span / 2):
                    tool = boolean(tool, cylinder(x, y, -1, width, h + 2), False)
                shape = boolean(shape, tool)
                volume -= h * (span * width + math.pi * (width / 2) ** 2)
    for x, y in p.centers:
        shape = boolean(shape, cylinder(x, y, -1, p.drill, h + 2))
        volume -= math.pi * (p.drill / 2) ** 2 * h
    return shape, volume


def write(p, *, design=solid):
    shape, expected = design(p)
    dest = ROOT / p.key
    dest.mkdir(exist_ok=True, parents=True)
    step = dest / (p.key + ".step")
    out = STEPControl_Writer()
    assert out.Transfer(shape, STEPControl_AsIs) == IFSelect_RetDone
    assert out.Write(str(step)) == IFSelect_RetDone
    reader = STEPControl_Reader()
    assert reader.ReadFile(str(step)) == IFSelect_RetDone
    assert reader.TransferRoots() == 1
    actual = reader.OneShape()
    assert BRepCheck_Analyzer(actual).IsValid(), p.key
    mass = GProp_GProps()
    BRepGProp.VolumeProperties_s(actual, mass)
    assert math.isclose(mass.Mass(), expected, rel_tol=1e-7), (p.key, mass.Mass(), expected)
    mesh = BRepMesh_IncrementalMesh(actual, 0.015, False, 0.035, True)
    assert mesh.IsDone()
    stl = StlAPI_Writer()
    stl.ASCIIMode = False
    assert stl.Write(actual, str(dest / "render.stl"))
    print(p.key, "volume mm3", round(expected, 3))


if __name__ == "__main__":
    for part in PACKS:
        write(part)
