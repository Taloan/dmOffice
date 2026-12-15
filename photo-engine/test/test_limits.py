"""Pixelgrenze: kleine Datei mit riesigen Abmessungen wird an jedem Einstieg vor dem Dekodieren abgewiesen.

Start (im Ordner photo-engine):  python test/test_limits.py
"""
import io
import os
import sys

os.environ["PHOTO_ENGINE_MAX_PIXELS"] = "1000000"  # 1 MP für den Test
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from PIL import Image  # noqa: E402

from engine.jpegio import develop_jpeg  # noqa: E402
from engine.schema import neutral_corrections  # noqa: E402
from engine.limits import ImageTooLarge  # noqa: E402
from engine.metrics import load_image  # noqa: E402
from engine.preview import preview_jpeg  # noqa: E402
from engine.lens import _decode_gray  # noqa: E402


def png(w, h):
    b = io.BytesIO()
    Image.new("L", (w, h)).save(b, "PNG")
    return b.getvalue()


def tiff(w, h):
    b = io.BytesIO()
    Image.new("L", (w, h)).save(b, "TIFF", compression="tiff_deflate")
    return b.getvalue()


big = {"png": png(2000, 1000), "tiff": tiff(2000, 1000)}
small = png(800, 600)

for name, data in big.items():
    for label, fn in [("load_image", lambda d: load_image(d)),
                      ("preview_jpeg", lambda d: preview_jpeg(d, max_edge=256)),
                      ("develop_jpeg Vorschau", lambda d: develop_jpeg(d, neutral_corrections(), max_edge=256)),
                      ("develop_jpeg voll", lambda d: develop_jpeg(d, neutral_corrections())),
                      ("lens._decode_gray", _decode_gray)]:
        try:
            fn(data)
        except ImageTooLarge:
            continue
        raise AssertionError(f"{label} ({name}): Pixelgrenze nicht geprüft")

load_image(small)
preview_jpeg(small, max_edge=256)
develop_jpeg(small, neutral_corrections(), max_edge=256)
_decode_gray(small)
print("ok")
