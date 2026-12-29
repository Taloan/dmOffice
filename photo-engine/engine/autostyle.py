"""Automatik für RAW-Bilder: ein fester Bearbeitungsstil, dazu die Belichtung nach der Bildhelligkeit.

Grundlage sind rund 2900 in Lightroom bearbeitete Aufnahmen (23.12.2026). Lichter, Tiefen, Weiß und Schwarz ließen sich
daraus nicht aus dem Bildinhalt vorhersagen, weder mit Regeln noch mit einem Netz: Sie folgen einem Stil und kaum dem
einzelnen Bild. Die Belichtung dagegen hängt an der Helligkeit des Bildes. Gemessen an 60 Aufnahmen aus 60 Serien liegt
das Ergebnis so näher an der Handbearbeitung als jede geprüfte bildabhängige Regel.

Die Werte gelten für die Regler, wie develop.py sie auf Szenendaten umsetzt (Stärke an Lightroom abgestimmt).
"""

from __future__ import annotations

import cv2
import numpy as np

from .develop import apply_corrections
from .schema import sanitize

STYLE = {"highlights": -60, "shadows": 46, "whites": 10, "blacks": -16, "contrast": 5, "vibrance": 15}
TARGET_L = 46.0        # mittlere Helligkeit (Lab L) der bearbeiteten Aufnahmen
TOWARD = 0.5           # Anteil des Wegs zur Zielhelligkeit: dunkle Motive bleiben dunkler, helle heller
EV_RANGE = (-1.0, 1.5)
SOLVE_EDGE = 400       # lange Kante der Fassung, an der die Belichtung gesucht wird


def _mean_l(rgb: np.ndarray) -> float:
    return float(cv2.cvtColor(rgb.astype(np.float32) * np.float32(1 / 255.0), cv2.COLOR_RGB2Lab)[..., 0].mean())


def exposure_for(rgb: np.ndarray, scene, glob: dict, target: float = TARGET_L) -> float:
    """Belichtung, mit der das entwickelte Bild die Zielhelligkeit hätte (Suche an einer kleinen Fassung)."""
    h, w = rgb.shape[:2]
    f = min(1.0, SOLVE_EDGE / max(h, w))
    small = rgb if f == 1.0 else cv2.resize(rgb, (round(w * f), round(h * f)), interpolation=cv2.INTER_AREA)
    sc = scene.resized(small.shape[1], small.shape[0])
    lo, hi = -2.0, 3.0
    for _ in range(8):
        ev = (lo + hi) / 2
        out = apply_corrections(small.copy(), sanitize({"process": 2, "global": dict(glob, exposure_ev=ev)}), simulate=True, scene=sc)
        lo, hi = (ev, hi) if _mean_l(out) < target else (lo, ev)
    return (lo + hi) / 2


def apply(corr: dict, rgb: np.ndarray, scene, tags: list[str], notes: list[str]) -> None:
    """Setzt die Tonwerte in corr["global"] auf den Stil und die Belichtung auf den halben Weg zur Zielhelligkeit."""
    g = corr["global"]
    for k in ("exposure_ev", "highlights", "shadows", "whites", "blacks", "contrast", "vibrance", "saturation", "clarity",
              "dehaze", "temperature_shift", "tint_shift"):
        g[k] = 0
    g.update(STYLE)
    ev = TOWARD * exposure_for(rgb, scene, g)
    lo, hi = EV_RANGE
    # Nacht, Dämmerung und bewusst dunkle Bilder nur mäßig aufhellen, bewusst helle kaum abdunkeln
    if {"night", "dusk", "low_key"} & set(tags):
        hi = 0.6
    if "high_key" in tags:
        lo = -0.2
    g["exposure_ev"] = round(float(np.clip(ev, lo, hi)) * 20) / 20
    # Der Stil hellt die Tiefen schon im ganzen Bild auf: keine zweite Anhebung am Motiv
    sa = corr.get("subject_adjustments")
    if sa:
        sa["apply"] = False
        sa["exposure_ev"] = 0
        sa["shadows"] = 0
    notes[:] = [n for n in notes if n.startswith("Horizont")]
    notes.insert(0, f"Stil-Automatik: Lichter zurück, Tiefen auf, Belichtung {g['exposure_ev']:+.2f} EV nach Bildhelligkeit")
