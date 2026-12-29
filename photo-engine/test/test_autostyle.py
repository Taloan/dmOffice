"""Automatik für RAW in Fassung 2: fester Stil, Belichtung nach Bildhelligkeit; ohne Szenendaten und in Fassung 1 gelten die bisherigen Regeln."""
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from engine import analyzer, autostyle  # noqa: E402
from engine import tonemap as tm  # noqa: E402


def picture(level, h=200, w=300):
    """Verlauf um die Helligkeit level (sRGB 0…1) mit etwas Struktur, als 8-Bit-Bild und Szenendaten."""
    rng = np.random.default_rng(5)
    x = np.clip(level + np.linspace(-0.15, 0.15, w)[None, :, None] + rng.normal(0, 0.02, (h, w, 3)), 0.01, 0.99)
    base16 = (x * 65535).astype(np.uint16)
    curve = np.linspace(0.0, 1.0, 256, dtype=np.float32)
    return (x * 255 + 0.5).astype(np.uint8), tm.Scene(base16, curve)


def main():
    dark, sc_d = picture(0.22)
    mid, sc_m = picture(0.45)
    bright, sc_b = picture(0.75)
    g_d = analyzer.analyze(dark.copy(), raw=sc_d, process=2)["global"]
    g_m = analyzer.analyze(mid.copy(), raw=sc_m, process=2)["global"]
    g_b = analyzer.analyze(bright.copy(), raw=sc_b, process=2)["global"]
    for g in (g_d, g_m, g_b):
        for k, v in autostyle.STYLE.items():
            assert g[k] == v, (k, g[k], v)
        assert autostyle.EV_RANGE[0] <= g["exposure_ev"] <= autostyle.EV_RANGE[1]
    # dunkle Bilder werden angehoben, helle zurückgenommen - jeweils nur einen Teil des Wegs
    assert g_d["exposure_ev"] > g_m["exposure_ev"] > g_b["exposure_ev"], (g_d["exposure_ev"], g_m["exposure_ev"], g_b["exposure_ev"])
    assert g_d["exposure_ev"] > 0.1 and g_b["exposure_ev"] < -0.1
    full = autostyle.exposure_for(dark, sc_d, dict(g_d, exposure_ev=0))
    assert abs(g_d["exposure_ev"] - autostyle.TOWARD * full) < 0.06 or g_d["exposure_ev"] in autostyle.EV_RANGE
    # ohne Szenendaten (JPG) greift der Stil nicht
    g_j = analyzer.analyze(mid.copy(), process=2)["global"]
    assert g_j["highlights"] != autostyle.STYLE["highlights"] or g_j["shadows"] != autostyle.STYLE["shadows"]
    # Fassung 1 (Vorgabe): der Vorschlag bleibt, wie er war - auch wenn Szenendaten da sind
    old = analyzer.analyze(mid.copy(), raw=sc_m)
    assert old["process"] == 1 and old["global"] == analyzer.analyze(mid.copy())["global"]
    assert analyzer.analyze(mid.copy(), raw=sc_m, process=2)["process"] == 2
    print("ok", g_d["exposure_ev"], g_m["exposure_ev"], g_b["exposure_ev"])


if __name__ == "__main__":
    main()
