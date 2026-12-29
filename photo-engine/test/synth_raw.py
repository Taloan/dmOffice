"""Künstliche RAW-Dateien (DNG, unkomprimiert) für die Tests: Farbmuster Bayer oder X-Trans, mit eingebettetem Kamerabild."""
import io
import struct

import numpy as np
from PIL import Image

XYZ_TO_SRGB = np.array([[3.2404542, -1.5371385, -0.4985314], [-0.9692660, 1.8760108, 0.0415560], [0.0556434, -0.2040259, 1.0572252]])
BAYER = np.array([[0, 1], [1, 2]])
XTRANS = np.array([[1, 1, 0, 1, 1, 2], [1, 1, 2, 1, 1, 0], [2, 0, 1, 0, 2, 1], [1, 1, 2, 1, 1, 0], [1, 1, 0, 1, 1, 2], [0, 2, 1, 2, 0, 1]])
NEUTRAL = np.array([0.5, 1.0, 0.6])  # Grau, wie es der Sensor sieht: Grün brennt zuerst aus
BLACK, WHITE = 512, 15871


def _entry(tag, typ, vals):
    fmt = {1: "B", 3: "H", 4: "I", 5: "II", 10: "ii"}.get(typ)
    if typ == 2:
        raw = vals.encode() + b"\0"
        return tag, typ, len(raw), raw
    if typ in (5, 10):
        return tag, typ, len(vals), b"".join(struct.pack("<" + fmt, round(v * 1000000), 1000000) for v in vals)
    return tag, typ, len(vals), struct.pack("<%d%s" % (len(vals), fmt), *vals)


def _ifd(entries, offset):
    entries = sorted(entries)
    far, head, tail = offset + 2 + 12 * len(entries) + 4, struct.pack("<H", len(entries)), b""
    for tag, typ, n, raw in entries:
        if len(raw) <= 4:
            value = raw.ljust(4, b"\0")
        else:
            value = struct.pack("<I", far + len(tail))
            tail += raw + b"\0" * (len(raw) % 2)
        head += struct.pack("<HHI", tag, typ, n) + value
    return head + b"\0\0\0\0" + tail


def dng(light, camera, pattern=BAYER, noise=0.0, mix=None):
    """light: Szene als lineares sRGB (H×W×3), 1,0 = der Grünkanal ist gerade gesättigt. camera: Kamerabild (uint8).
    mix: Matrix Sensorfarben → sRGB (Zeilensumme 1). Ohne sie sieht der Sensor sRGB; echte Sensoren sehen Farben blasser,
    kräftige Farben reichen in sRGB deshalb über Weiß hinaus, lange bevor ein Kanal des Sensors gesättigt ist."""
    h, w = light.shape[:2]
    unmix = np.eye(3) if mix is None else np.linalg.inv(np.asarray(mix, np.float64))
    # Grau (1, 1, 1) füllt Grün ganz, Rot zur Hälfte und Blau zu 60 %: beide zeichnen darüber hinaus weiter auf
    seen = (light @ unmix.T) * NEUTRAL
    ph, pw = pattern.shape
    plane = np.take_along_axis(seen, np.tile(pattern, (h // ph + 1, w // pw + 1))[:h, :w, None], axis=2)[..., 0]
    if noise:
        plane = plane + np.random.default_rng(1).normal(0, noise, plane.shape)
    raw = np.clip(plane * (WHITE - BLACK) + BLACK, 0, WHITE).astype("<u2").tobytes()
    jpg = io.BytesIO()
    Image.fromarray(camera).save(jpg, "JPEG", quality=95, subsampling=0)
    jpg = jpg.getvalue()
    start = 8192
    main = [_entry(254, 4, [0]), _entry(256, 4, [w]), _entry(257, 4, [h]), _entry(258, 3, [16]), _entry(259, 3, [1]), _entry(262, 3, [32803]),
            _entry(271, 2, "dmOffice"), _entry(272, 2, "Test"), _entry(273, 4, [start]), _entry(274, 3, [1]), _entry(277, 3, [1]),
            _entry(278, 4, [h]), _entry(279, 4, [len(raw)]), _entry(330, 4, [4096]), _entry(33421, 3, [ph, pw]),
            _entry(33422, 1, [int(v) for v in pattern.reshape(-1)]), _entry(50706, 1, [1, 4, 0, 0]), _entry(50708, 2, "dmOffice Test"),
            _entry(50714, 3, [BLACK]), _entry(50717, 3, [WHITE]), _entry(50721, 10, list((np.diag(NEUTRAL) @ unmix @ XYZ_TO_SRGB).reshape(-1))),
            _entry(50728, 5, list(NEUTRAL)), _entry(50778, 3, [21])]
    sub = [_entry(254, 4, [1]), _entry(256, 4, [camera.shape[1]]), _entry(257, 4, [camera.shape[0]]), _entry(258, 3, [8, 8, 8]), _entry(259, 3, [7]),
           _entry(262, 3, [6]), _entry(273, 4, [start + len(raw)]), _entry(277, 3, [3]), _entry(278, 4, [camera.shape[0]]), _entry(279, 4, [len(jpg)])]
    head = bytearray(start)
    head[:8] = b"II*\0" + struct.pack("<I", 8)
    for at, block in ((8, _ifd(main, 8)), (4096, _ifd(sub, 4096))):
        head[at:at + len(block)] = block
    return bytes(head) + raw + jpg


def camera_picture(light):
    """Kamerabild dazu: weiche Kurve je Kanal, helle Farben werden blasser."""
    v = 1.0 - np.exp(-2.2 * np.clip(light, 0, None))
    return (np.clip(np.where(v <= 0.0031308, v * 12.92, 1.055 * np.maximum(v, 1e-9) ** (1 / 2.4) - 0.055), 0, 1) * 255 + 0.5).astype(np.uint8)
