"""PDF authoring primitives. All page geometry and type sizes below are in millimetres."""

import os
from pathlib import Path

from reportlab.lib.colors import HexColor
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

ROOT = Path(os.environ["MM_ART"])
NAVY = "#11273c"
BLUE = "#1e5178"
TEAL = "#006b64"
MUTE = "#506476"
RULE = "#a8b8c4"
LIGHT = "#edf3f7"
WHITE = "#ffffff"
BLACK = "#101820"
ACCENT = "#9c4219"
for name, file in [("Text", "msyh.ttc"), ("Strong", "msyhbd.ttc")]:
    source = Path(os.environ.get("MM_FONTS", "/mnt/c/Windows/Fonts")) / file
    pdfmetrics.registerFont(TTFont(name, str(source), subfontIndex=0))


def photo(p):
    return ROOT / p.key / (p.key + ".jpg")


class Paper:
    def __init__(self, path, title, w=297, h=210):
        self.c = c = Canvas(str(path), pagesize=(w * mm, h * mm), pageCompression=1, invariant=1)
        c.setTitle(title)
        c.setAuthor("MiniMOM | 星桥精密 · 虚构体验工厂")
        c.setSubject("教学样件专用 · 未经工程审核 · 禁止投产")
        c.scale(mm, mm)
        c.setLineCap(1)
        c.setLineJoin(1)

    def end(self):
        self.c.showPage()
        self.c.save()

    def txt(self, x, y, value, size=3.45, weight=False, colour=BLACK, anchor="left", width=None, angle=0):
        c = self.c
        c.saveState()
        c.translate(x, y)
        c.rotate(angle)
        value = str(value)
        font = "Strong" if weight else "Text"
        actual = pdfmetrics.stringWidth(value, font, size)
        if width and actual > width:
            size *= width / actual
            if size < 2.28:
                raise ValueError(f"Insufficient text width for {value}: {size}")
        c.setFillColor(HexColor(colour))
        c.setFont(font, size)
        {"left": c.drawString, "center": c.drawCentredString, "right": c.drawRightString}[anchor](0, 0, value)
        c.restoreState()

    def image(self, p, x, y, w):
        self.c.drawImage(str(photo(p)), x, y, width=w, height=w * 2 / 3, mask="auto")

    def line(self, x, y, X, Y, width=0.25, colour=BLACK, dash=None):
        c = self.c
        c.saveState()
        c.setStrokeColor(HexColor(colour))
        c.setLineWidth(width)
        if dash:
            c.setDash(dash)
        c.line(x, y, X, Y)
        c.restoreState()

    def rect(self, x, y, w, h, fill=None, border=None, width=0.25):
        c = self.c
        c.saveState()
        if fill:
            c.setFillColor(HexColor(fill))
        if border:
            c.setLineWidth(width)
            c.setStrokeColor(HexColor(border))
        c.rect(x, y, w, h, stroke=bool(border), fill=bool(fill))
        c.restoreState()

    def path(self, points, width=0.55, fill=None, stroke=True, closed=True, hatch=False):
        c = self.c
        c.saveState()
        path = c.beginPath()
        path.moveTo(*points[0])
        for xy in points[1:]:
            path.lineTo(*xy)
        if closed:
            path.close()
        c.setLineWidth(width)
        if fill:
            c.setFillColor(HexColor(fill))
        c.setStrokeColor(HexColor(BLACK))
        c.drawPath(path, stroke=stroke, fill=bool(fill))
        if hatch:
            c.clipPath(path, stroke=0)
            xs, ys = zip(*points, strict=True)
            a, b = min(ys), max(ys)
            for x in range(int(min(xs) - (b - a)), int(max(xs)) + 4, 4):
                self.line(x, a, x + b - a, b, 0.18)
        c.restoreState()

    def label(self, x, y, title, value, w):
        self.txt(x, y, title, 2.8, True, MUTE)
        self.txt(x, y - 6, value, 3.7, True, NAVY, width=w)

    def paragraph(self, x, y, txt, w, size=3.15, lead=5, colour=BLACK, lines=3):
        row = ""
        rows = []
        for letter in txt:
            if pdfmetrics.stringWidth(row + letter, "Text", size) > w:
                rows.append(row)
                row = ""
            row += letter
        rows.append(row)
        if len(rows) > lines:
            raise ValueError(f"Overflow: {txt} (needs {len(rows)} rows)")
        for i, line in enumerate(rows):
            self.txt(x, y - i * lead, line, size, False, colour)
