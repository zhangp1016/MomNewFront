"""One short-lived worker per document page. No paths or URIs from the upload."""

import base64
import io
import json
import sys


def render(data: bytes, number: int, ext: str):
    from PIL import Image, ImageOps

    Image.MAX_IMAGE_PIXELS = 24_000_000
    if ext == "pdf" and data.startswith(b"%PDF-"):
        import pypdfium2 as pdfium

        pdf = pdfium.PdfDocument(data)
        count = len(pdf)
        page = pdf[number - 1]
        width, height = page.get_size()
        if min(width, height) < 1:
            raise ValueError
        pixels = page.render(scale=min(4, 2400 / max(width, height)))
        img = pixels.to_pil().convert("RGB")
    elif ext in {"jpg", "jpeg", "png", "webp", "tif", "tiff", "bmp"}:
        raw = Image.open(io.BytesIO(data), formats=["JPEG", "PNG", "WEBP", "TIFF", "BMP"])
        count = getattr(raw, "n_frames", 1)
        raw.seek(max(0, number - 1))
        raw.thumbnail((300, 200) if number == 0 else (2400, 2400))
        img = ImageOps.exif_transpose(raw).convert("RGBA")
        bg = Image.new("RGB", img.size, "white")
        bg.paste(img, mask=img.getchannel("A"))
        img = bg
    elif ext in {"txt", "csv", "md"}:
        try:
            content = data.decode("utf-8-sig")
        except UnicodeError:
            content = data.decode("gb18030")
        if "\x00" in content:
            raise ValueError
        offset = (number - 1) * 3200
        if offset >= len(content):
            raise ValueError
        return {"text": content[offset : offset + 3200], "pages": (len(content) + 3199) // 3200}
    else:
        raise ValueError
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=90)
    return {"image": base64.b64encode(buf.getvalue()).decode("ascii"), "pages": count}


if __name__ == "__main__":
    if sys.platform.startswith("linux"):
        import resource

        resource.setrlimit(resource.RLIMIT_CPU, (6, 7))
        resource.setrlimit(resource.RLIMIT_AS, (768 * 1024 * 1024,) * 2)
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    result = render(sys.stdin.buffer.read(), int(sys.argv[1]), sys.argv[2])
    print(json.dumps(result))
