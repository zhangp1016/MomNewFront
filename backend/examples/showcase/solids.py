"""Generate solids, audit analytic volumes and pass the actual STEP file to the renderer."""

from math import pi

from ..experience.geometry import block, boolean, cylinder, write
from .parts import INCOMING, PARTS


def rounded(x, y, z, length, width, r, depth):
    dx, dy = length / 2 - r, width / 2 - r
    result = block(x - dx, y - width / 2, z, 2 * dx, width, depth)
    if dy:
        result = boolean(result, block(x - length / 2, y - dy, z, length, 2 * dy, depth), False)
    for u in (-dx, dx):
        for v in sorted({-dy, dy}):
            result = boolean(result, cylinder(x + u, y + v, z, 2 * r, depth), False)
    return result


def area(d):
    return pi * d**2 / 4


def design(p):
    h = p.height
    if p.profile:
        shape, z, volume = None, 0, 0
        for height, diameter in p.profile:
            section = cylinder(0, 0, z, diameter, height)
            shape = section if shape is None else boolean(shape, section, False)
            volume += area(diameter) * height
            z += height
    else:
        length, w, _ = p.box
        shape = block(-length / 2, -w / 2, 0, length, w, p.foot)
        volume = length * w * p.foot

    if p.fork:
        base, outside, gap, width, d, z = p.fork
        for x in (-outside / 2, gap / 2):
            shape = boolean(shape, block(x, -width / 2, base, (outside - gap) / 2, width, h - base), False)
        shape = boolean(shape, cylinder(-outside / 2 - 1, 0, z, d, outside + 2, True))
        volume += (outside - gap) * ((h - base) * width - area(d))

    if p.bore:
        shape = boolean(shape, cylinder(0, 0, -1, p.bore, h + 2))
        volume -= area(p.bore) * h
    if p.register:
        d, depth = p.register
        shape = boolean(shape, cylinder(0, 0, h - depth, d, depth + 1))
        volume -= (area(d) - area(p.bore)) * depth
    if p.seal:
        od, inside, depth = p.seal
        tool = boolean(
            cylinder(0, 0, h - depth, od, depth + 1), cylinder(0, 0, h - depth - 1, inside, depth + 3)
        )
        shape = boolean(shape, tool)
        volume -= (area(od) - area(inside)) * depth
    for x, y in p.centers:
        shape = boolean(shape, cylinder(x, y, -1, p.drill, p.foot + 2))
        volume -= area(p.drill) * p.foot
        if p.spot:
            d, depth = p.spot
            shape = boolean(shape, cylinder(x, y, p.foot - depth, d, depth + 1))
            volume -= (area(d) - area(p.drill)) * depth
    if p.ports:
        pitch, d, od, depth = p.ports
        for x in (-pitch / 2, pitch / 2):
            shape = boolean(shape, cylinder(x, 0, -1, d, h + 2))
            shape = boolean(shape, cylinder(x, 0, h - depth, od, depth + 1))
            volume -= area(d) * h + (area(od) - area(d)) * depth
    if p.windows:
        pitch, length, w, r, depth = p.windows
        for x in (-pitch / 2, pitch / 2):
            shape = boolean(shape, rounded(x, 0, h - depth, length, w, r, depth + 1))
            volume -= (length * w - (4 - pi) * r**2) * depth
    if p.slots:
        px, py, length, d = p.slots
        for x in (-px / 2, px / 2):
            for y in (-py / 2, py / 2):
                shape = boolean(shape, rounded(x, y, -1, length, d, d / 2, h + 2))
                volume -= ((length - d) * d + area(d)) * h
    return shape, volume


if __name__ == "__main__":
    for design_part in (*PARTS, INCOMING):
        write(design_part, design=design)
