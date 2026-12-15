"""Innenraum-Porträt: Gesicht vor hellem Fenster, offene Blende, kurze Zeit, niedrige ISO.

Früher galt so ein Bild als „Schatten/Wald“ (Zeit + ISO ohne Blende) und die Belichtung wurde auf
+0,15 EV gedeckelt; aufgehellte Haut wurde rot. Synthetisches Bild, kein echtes Foto.

Start (im Ordner photo-engine):  python test/test_indoor.py
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import cv2  # noqa: E402
import numpy as np  # noqa: E402

from engine import analyzer, metrics as M  # noqa: E402
from engine.develop import apply_corrections  # noqa: E402
from engine.schema import neutral_corrections  # noqa: E402

H, W = 800, 1200
FACE = (620, 60, 420, 560)  # x, y, w, h
EXIF_INDOOR = {"exposure_time": 0.01, "f_number": 2.0, "iso": 250, "hour": 14}   # LW ≈ 7,3
EXIF_SHADE = {"exposure_time": 0.01, "f_number": 8.0, "iso": 250, "hour": 14}    # LW ≈ 11,3


def scene() -> np.ndarray:
    rng = np.random.default_rng(4)
    img = np.full((H, W, 3), (22, 18, 16), np.float32)            # dunkler Raum
    img[0:260, 80:560] = (226, 228, 230)                          # Fenster
    img[300:800, 80:560] = (40, 34, 30)                           # Möbel
    x, y, w, h = FACE
    cv2.ellipse(img, (x + w // 2, y + h // 2), (w // 2, h // 2), 0, 0, 360, (42, 18, 9), -1)  # Haut, kamera-typisch zu rot
    img[640:800, 640:1000] = (60, 4, 8)                           # kräftig rotes Shirt
    img += rng.normal(0, 1.5, img.shape).astype(np.float32)
    return np.clip(img, 0, 255).astype(np.uint8)


def fake_face(rgb):
    x, y, w, h = FACE
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    return {"source": "face", "count": 1, "face_area_frac": w * h / (W * H),
            "region": M._norm(x, y, w, h, W, H), "faces": [M._norm(x, y, w, h, W, H)],
            "subject_mean": float(gray[y:y + h, x:x + w].mean())}


def lab_at(img, box):
    x, y, w, h = box
    sub = img[y:y + h, x:x + w].astype(np.float32) / 255.0
    lab = cv2.cvtColor(sub, cv2.COLOR_RGB2Lab)
    L, A, B = (float(np.median(lab[..., i])) for i in range(3))
    return L, float(np.hypot(A, B))


def main() -> None:
    rgb = scene()
    M.detect_subject = fake_face  # Gesichtsfinder braucht ein echtes Gesicht – hier vorgegeben

    # Hautanteil auch im dunklen Original messbar
    assert M.color_metrics(rgb)["skin_frac"] > 0.05, "Haut im dunklen Bild nicht gefunden"

    shade = analyzer.analyze(rgb, EXIF_SHADE)
    assert "indoor" not in shade["metrics"]["scene"], shade["metrics"]["scene"]

    c = analyzer.analyze(rgb, EXIF_INDOOR)
    tags, g = c["metrics"]["scene"], c["global"]
    assert "indoor" in tags and "portrait" in tags, tags
    assert not {"shade", "backlight", "low_key"} & set(tags), tags
    assert g["exposure_ev"] >= 1.0, g
    assert g["highlights"] <= -40, g

    out = apply_corrections(rgb, c)
    cheek = (FACE[0] + 140, FACE[1] + 220, 120, 120)
    L0, _ = lab_at(rgb, cheek)
    L1, C1 = lab_at(out, cheek)
    assert L1 > L0 + 15, (L0, L1)                     # Gesicht deutlich heller
    assert C1 <= 0.7 * L1 + 6 + 2, (L1, C1)           # Haut nicht übersättigt
    _, Cs = lab_at(out, (680, 680, 260, 100))
    assert Cs > max(35, C1 + 8), (Cs, C1)             # rotes Shirt bleibt kräftig
    win = out[20:240, 100:540].astype(np.float32).mean()
    assert win < 245, win                              # Fenster brennt nicht aus
    print("ok", tags, {k: v for k, v in g.items() if v}, f"Haut L {L0:.0f}→{L1:.0f} C {C1:.0f}, Shirt C {Cs:.0f}, Fenster {win:.0f}")


def check_window_detail():
    """Kräftig anheben und Lichter zurücknehmen: helle Stufen bleiben unterscheidbar, keine graue Fläche mit weißen Inseln."""
    ramp = np.repeat(np.tile(np.linspace(0, 255, 1600).astype(np.uint8), (400, 1))[..., None], 3, 2)
    c = neutral_corrections()
    c["global"].update(exposure_ev=2.0, highlights=-70)
    y = apply_corrections(ramp, c)[200, :, 1].astype(int)
    assert (np.maximum.accumulate(y) - y).max() <= 2, "Tonwertumkehr in den Lichtern"
    assert y[1440] - y[960] >= 12, (y[960], y[1440])
    assert y[1440] < 245 and y[-1] >= 250, (y[1440], y[-1])


if __name__ == "__main__":
    main()
    check_window_detail()
    print("ok Lichter")
