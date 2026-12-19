"""Small checks on every distributed sheet, image, part and annotated NC listing."""

import re
from io import BytesIO
from zipfile import ZipFile

import pypdfium2 as pdf
import pytest
from PIL import Image

from examples.experience.install import install
from examples.experience.kit import KIT, open_kit
from examples.experience.parts import PACKS


def test_originals_and_non_moving_training_programs():
    kit = open_kit()
    assert len(kit) == len(PACKS) == 13
    for p in PACKS:
        files = kit[p.key]
        assert len(files) == 9
        with Image.open(BytesIO(files["image"][2])) as image:
            assert image.format == "JPEG" and image.size == (1350, 900)
            image.verify()
        part = files["model"][2].strip()
        assert part.startswith(b"ISO-10303-21;") and part.endswith(b"END-ISO-10303-21;")
        assert b"MANIFOLD_SOLID_BREP" in part or b"BREP_WITH_VOIDS" in part
        for key in ("drawing", "route", "step1", "step2", "quality"):
            with pdf.PdfDocument(files[key][2]) as document:
                assert len(document) == 1
                page = document[0]
                mm = tuple(round(n * 25.4 / 72) for n in page.get_size())
                assert mm == ((420, 297) if key == "drawing" else (297, 210))
                content = page.get_textpage().get_text_range()
                assert p.key.rsplit("-", 1)[0] in content and "星桥精密" in content
        for n in (1, 2):
            lines = files[f"nc{n}"][2].decode("ascii").splitlines()
            bare = [line for line in lines if not re.fullmatch(r"\([^()]*\)", line)]
            assert bare == ["%", p.program(n), "N0010 M30", "%"]
            assert "DO NOT RUN" in lines[2] and p.key in lines[3]
            assert any(line.startswith("(N") and " G" in line for line in lines)


def test_modified_kit_rejected(tmp_path):
    altered = tmp_path / "damaged.zip"
    with ZipFile(KIT) as source, ZipFile(altered, "w") as bundle:
        for name in source.namelist():
            bundle.writestr(name, b"changed" if name.endswith(".jpg") else source.read(name))
    with pytest.raises(ValueError, match="manifest"):
        open_kit(altered)


async def test_installer_refuses_to_replace_an_existing_workshop(tmp_path):
    existing = tmp_path / "experience.sqlite3"
    existing.write_bytes(b"previous work")
    with pytest.raises(FileExistsError):
        await install(tmp_path)
    assert existing.read_bytes() == b"previous work"
