"""Pixelgrenze für alle Einstiege (Schutz vor „Dekompressionsbomben“).

Pillows eigener Schutz ist abgeschaltet, weil er schon bei 200-MP-Handyfotos warnt.
Stattdessen prüft jeder Einstieg die Abmessungen aus dem Dateikopf, bevor dekodiert wird.
"""

from __future__ import annotations

import io
import os

from PIL import Image

Image.MAX_IMAGE_PIXELS = None  # eigene Grenze statt Pillows Bomben-Schutz
# Vollauflösung: ~3 Byte/Pixel Eingabe + JPEG-Puffer; 210 MP ≈ 1,3 GB Spitze
MAX_PIXELS = int(os.environ.get("PHOTO_ENGINE_MAX_PIXELS", "210000000"))


class ImageTooLarge(ValueError):
    pass


def check_size(width: int, height: int) -> None:
    """Wirft ImageTooLarge, wenn width × height über MAX_PIXELS liegt."""
    if int(width) * int(height) > MAX_PIXELS:
        raise ImageTooLarge(
            f"Bild hat {int(width) * int(height) / 1e6:.0f} MP, Grenze "
            f"{MAX_PIXELS / 1e6:.0f} MP (PHOTO_ENGINE_MAX_PIXELS)")


def open_image(data: bytes) -> Image.Image:
    """Image.open mit Pixelprüfung; liest nur den Kopf, dekodiert noch nicht."""
    im = Image.open(io.BytesIO(data))
    check_size(*im.size)
    return im
