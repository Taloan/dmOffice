"""Fassungen der Entwicklung: Werte ohne Kennzeichnung rechnet Fassung 1, und die bleibt, wie sie ist."""
import hashlib
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from engine import develop, develop_v1  # noqa: E402
from engine import tonemap as tm  # noqa: E402
from engine.schema import sanitize  # noqa: E402

# Prüfsumme von engine/develop_v1.py (Zeilenenden als LF). Wer sie ändern muss, ändert das Aussehen schon bearbeiteter Fotos.
V1_SHA256 = "f3949927f7ce37c7dd49cdbec0c8e5fd71e008711e8cea5f5c56390680e3edeb"

SLIDERS = dict(exposure_ev=0.4, contrast=20, highlights=-50, shadows=40, whites=10, blacks=-10, temperature_shift=8,
               tint_shift=-4, vibrance=20, saturation=5, clarity=25, dehaze=30, sharpen=20)


def picture(h=240, w=360):
    rng = np.random.default_rng(3)
    x = np.linspace(0.03, 0.97, w)[None, :, None] * np.linspace(0.6, 1.0, h)[:, None, None]
    x = np.clip(x * np.array([1.0, 0.95, 0.85]) + rng.normal(0, 0.02, (h, w, 3)), 0, 1)
    scene = tm.Scene((x * 65535).astype(np.uint16), np.linspace(0.0, 1.0, 256, dtype=np.float32))
    return (x * 255 + 0.5).astype(np.uint8), scene


def main():
    img, scene = picture()
    got = hashlib.sha256((ROOT / "engine" / "develop_v1.py").read_bytes().replace(b"\r\n", b"\n")).hexdigest()
    assert got == V1_SHA256, "engine/develop_v1.py wurde geändert: " + got
    for extra in ({}, {"process": 1}, {"process": "x"}, {"process": None}, {"process": float("inf")}, {"process": True}):
        c = sanitize(dict({"global": SLIDERS}, **extra))
        assert c["process"] == 1
        want = develop_v1.apply_corrections(img.copy(), c)
        # auch mit Szenendaten: Fassung 1 kennt sie nicht und rechnet wie immer
        assert np.array_equal(develop.apply_corrections(img.copy(), c), want)
        assert np.array_equal(develop.apply_corrections(img.copy(), c, scene=scene), want)
        assert np.array_equal(develop.apply_corrections(img.copy(), c, simulate=True),
                              develop_v1.apply_corrections(img.copy(), c, simulate=True))
    # ohne sanitize (Werte direkt vom Aufrufer) gilt dasselbe
    assert np.array_equal(develop.apply_corrections(img.copy(), {"global": SLIDERS, "crop": {}, "subject_adjustments": {}}),
                          develop_v1.apply_corrections(img.copy(), {"global": SLIDERS, "crop": {}, "subject_adjustments": {}}))
    new = sanitize({"process": 2, "global": SLIDERS})
    assert new["process"] == 2
    assert not np.array_equal(develop.apply_corrections(img.copy(), new, scene=scene), develop.apply_corrections(img.copy(), sanitize({"global": SLIDERS})))
    print("ok")


if __name__ == "__main__":
    main()
