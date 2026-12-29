"""Dunst entfernen: Ferne gewinnt Kontrast und Farbe, Nahes und Wolken bleiben, Streifen ändern nichts."""
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from engine import dehaze as dz  # noqa: E402
from engine import develop  # noqa: E402
from engine.schema import sanitize  # noqa: E402


def scene(h=240, w=360):
    """Dunkler Vordergrund unten, verschleierte Ferne in der Mitte, heller Himmel mit Wolke oben (lineares Licht)."""
    rng = np.random.default_rng(3)
    tex = rng.uniform(0.6, 1.4, (h, w, 1)).astype(np.float32)
    true = np.empty((h, w, 3), np.float32)
    true[:] = np.array([0.05, 0.12, 0.04], np.float32) * tex
    t = np.ones((h, w, 1), np.float32)
    t[: h * 2 // 3] = 0.3
    air = np.array([0.7, 0.72, 0.75], np.float32)
    img = true * t + air * (1 - t)
    img[: h // 4] = air * 0.97          # Wolke: so hell und farblos wie das Luftlicht
    return np.clip(img, 0, 1), h, w


def corr(dehaze):
    g = dict(exposure_ev=0, contrast=0, highlights=0, shadows=0, whites=0, blacks=0, temperature_shift=0, tint_shift=0,
             vibrance=0, saturation=0, clarity=0, dehaze=dehaze, sharpen=0)
    return sanitize({"process": 2, "global": g})


def main():
    lin, h, w = scene()
    far = (slice(h // 3, h * 2 // 3 - 10), slice(10, w - 10))
    near = (slice(h * 3 // 4, h - 5), slice(10, w - 10))
    cloud = (slice(5, h // 4 - 10), slice(10, w - 10))

    hz = dz.Haze(lin, 0.7)
    out = hz.apply_rows(lin, w, h, 0, h)
    assert out[far][..., 1].std() > 1.2 * lin[far][..., 1].std(), "die Ferne gewinnt Kontrast"
    # Nahes verliert nur den kleinen Schleier, den sein dunkelster Kanal hergibt
    assert np.abs(out[near] - lin[near]).mean() < 0.05, "Nahes ohne Dunst bleibt fast unverändert"
    assert out[cloud].mean() >= lin[cloud].mean() - 0.02, "die Wolke wird nicht dunkel"
    assert np.ptp(out[cloud].reshape(-1, 3).mean(axis=0)) < 0.08, "die Wolke bekommt keine Farbe"
    assert out.min() >= 0.0

    # streifenweise = am Stück
    parts = np.concatenate([hz.apply_rows(lin[y:y + 64], w, h, y, min(h, y + 64)) for y in range(0, h, 64)])
    assert np.abs(parts - out).max() < 1e-5, "Streifen ändern das Ergebnis nicht"

    # Regler 0 ändert nichts, negativ legt Dunst darüber
    assert dz.Haze(lin, 0.0).apply_rows(lin, w, h, 0, h) is lin
    more = dz.Haze(lin, -0.5).apply_rows(lin, w, h, 0, h)
    assert more[near].mean() > lin[near].mean() and more[near][..., 1].std() / more[near][..., 1].mean() < lin[near][..., 1].std() / lin[near][..., 1].mean()

    # über den ganzen Entwicklungsweg (8-Bit-Bild)
    img = (develop.lin_to_srgb(lin) * 255 + 0.5).astype(np.uint8)
    res = develop.apply_corrections(img.copy(), corr(70))
    assert res[far][..., 1].astype(np.float32).std() > 1.15 * img[far][..., 1].astype(np.float32).std()
    assert np.array_equal(develop.apply_corrections(img.copy(), corr(0)), img), "ohne Regler bleibt das Bild"
    print("ok")


if __name__ == "__main__":
    main()
