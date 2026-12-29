"""Lokale Tonwertanpassung: Tiefen, Lichter und Klarheit auf linearem Licht (ohne Server, künstliche Bilder).

Aufruf: python test/test_tonemap.py
"""
import sys

import numpy as np

sys.path.insert(0, ".")
from engine import develop, tonemap as tm  # noqa: E402
from engine.develop import apply_corrections  # noqa: E402
from engine.schema import sanitize  # noqa: E402

rng = np.random.default_rng(3)


def corr(**g):
    base = dict(exposure_ev=0, contrast=0, highlights=0, shadows=0, whites=0, blacks=0, temperature_shift=0, tint_shift=0,
                vibrance=0, saturation=0, clarity=0, dehaze=0, sharpen=0)
    base.update(g)
    return sanitize({"process": 2, "global": base})


def luma(a):
    return a.astype(np.float32) @ np.array([0.2126, 0.7152, 0.0722], np.float32)


def edge_image(h=600, w=900):
    """Links dunkel, rechts hell, harte Kante, feine Struktur auf beiden Seiten."""
    y = np.full((h, w), 28.0, np.float32)
    y[:, w // 2:] = 200.0
    y += rng.normal(0, 4, (h, w)).astype(np.float32)
    return np.clip(np.repeat(y[..., None], 3, 2), 0, 255).astype(np.uint8)


def raw_scene(h=600, w=900):
    """Szenendaten mit Zeichnung in den Lichtern, die die Wiedergabekurve fast wegdrückt: unten dunkel, oben ein heller
    Verlauf (Himmel mit Wolken) zwischen 35 % und 95 % der Sättigung. Die Kurve hebt um gut zwei Blendenstufen an."""
    lin = np.full((h, w), 0.012, np.float32)
    sky = np.linspace(0.35, 0.95, w, dtype=np.float32)[None, :] * (1.0 + 0.08 * np.sin(np.arange(h // 2, dtype=np.float32) / 9.0))[:, None]
    lin[:h // 2] = np.clip(sky, 0, 1)
    lin *= 1.0 + rng.normal(0, 0.02, (h, w)).astype(np.float32)
    base16 = (tm._enc(np.repeat(np.clip(lin, 0, 1)[..., None], 3, 2)) * 65535 + 0.5).astype(np.uint16)
    grid = np.linspace(0, 1, 4096, dtype=np.float32)
    curve = tm._enc(1.0 - np.exp(-5.0 * tm._dec(grid))) / float(tm._enc(np.array([1.0 - np.exp(-5.0)], np.float32))[0])
    scene = tm.Scene(base16, np.clip(curve, 0, 1).astype(np.float32))
    return scene, (scene.display(scene.lin_rows()) * 255 + 0.5).astype(np.uint8)


# 1) Ohne Tonwerte bleibt das Bild Byte für Byte gleich, mit und ohne Szenendaten
img = edge_image()
assert np.array_equal(apply_corrections(img, corr()), img)
scene, base = raw_scene()
assert np.array_equal(apply_corrections(base.copy(), corr(), scene=scene), base)
print("ok unverändert ohne Regler")

# 2) Tiefen heben das Dunkle, lassen das Helle, und an der Kante entsteht kein Saum
out = apply_corrections(img, corr(shadows=80))
L0, L1 = luma(img), luma(out)
w = img.shape[1]
dark_gain = L1[:, : w // 2 - 60].mean() - L0[:, : w // 2 - 60].mean()
bright_far = L1[:, w // 2 + 200:].mean()
assert dark_gain > 4, dark_gain   # sehr dunkle Fläche (27/255): spürbar heller, Schwarz bleibt satt wie in Lightroom (24.12.2026 an zwei Aufnahmen gemessen)
assert abs(bright_far - L0[:, w // 2 + 200:].mean()) < 4
for d in (3, 8, 20, 50):   # Spalten dicht an der Kante gegen die Fläche weit weg
    col_b = L1[:, w // 2 + d].mean()
    col_d = L1[:, w // 2 - 1 - d].mean()
    assert abs(col_b - bright_far) < 5, ("Saum auf der hellen Seite", d, col_b, bright_far)
    assert abs(col_d - L1[:, : w // 2 - 200].mean()) < 6, ("Saum auf der dunklen Seite", d, col_d)
assert L1[:, : w // 2].mean() < L1[:, w // 2:].mean() - 60     # Dunkel bleibt dunkler als Hell
# Feine Struktur in den angehobenen Tiefen bleibt (in Blendenstufen), wird also sichtbar statt flach
assert L1[:, : w // 2 - 60].std() >= 0.9 * L0[:, : w // 2 - 60].std()
print(f"ok Tiefen: +{dark_gain:.0f} im Dunklen, kein Saum")

# 3) Lichter bei einem RAW: Zeichnung, die die Wiedergabekurve zusammendrückt, kommt zurück; ohne Szenendaten geht das nicht
h = base.shape[0]
sky0 = luma(base)[: h // 2]
with_scene = luma(apply_corrections(base.copy(), corr(highlights=-80), scene=scene))[: h // 2]
without = luma(apply_corrections(base.copy(), corr(highlights=-80)))[: h // 2]
span = lambda a: float(np.percentile(a, 97) - np.percentile(a, 3))  # noqa: E731
assert span(with_scene) > 1.6 * span(sky0), (span(sky0), span(with_scene))
assert span(with_scene) > 1.1 * span(without), (span(without), span(with_scene))
# der dunkle Teil bleibt, wo er war
assert abs(luma(apply_corrections(base.copy(), corr(highlights=-80), scene=scene))[h // 2 + 40:].mean() - luma(base)[h // 2 + 40:].mean()) < 3
print(f"ok Lichter: Umfang im Himmel {span(sky0):.0f} → {span(with_scene):.0f} (ohne Szenendaten {span(without):.0f})")

# 4) Reines Weiß bleibt weiß, auch mit Lichter −100
white = np.full((300, 400, 3), 255, np.uint8)
white[100:200, 100:300] = 120
o = apply_corrections(white, corr(highlights=-100))
assert o[:20, :60].min() >= 250 and o[-20:, -60:].min() >= 250, (o[:20, :60].min(), o[-20:, -60:].min())   # Weiß in der Fläche
assert o[:60].min() >= 235, o[:60].min()   # neben dem grauen Feld höchstens ein schwacher Hof
print("ok Weiß bleibt weiß")

# 5) Das Ergebnis hängt nicht von der Streifenhöhe ab
big = np.kron(edge_image(300, 450), np.ones((3, 3, 1), np.uint8))
c = corr(shadows=60, highlights=-50, clarity=30)
a = apply_corrections(big, c)
old = develop.STRIP
try:
    develop.STRIP = 97
    b = apply_corrections(big, c)
finally:
    develop.STRIP = old
assert np.abs(a.astype(int) - b.astype(int)).max() <= 1
print("ok Streifen")

# 6) Vorschau und volle Auflösung sehen gleich aus (gleiche Helligkeitsverteilung)
import cv2  # noqa: E402
small = cv2.resize(big, (big.shape[1] // 3, big.shape[0] // 3), interpolation=cv2.INTER_AREA)
fa = cv2.resize(a, (small.shape[1], small.shape[0]), interpolation=cv2.INTER_AREA)
sa = apply_corrections(small, c)
assert np.abs(luma(fa) - luma(sa)).mean() < 2.5, np.abs(luma(fa) - luma(sa)).mean()
print("ok Vorschau wie Vollbild")

# 7) Die Kurve bleibt streng steigend, auch mit beiden Reglern am Anschlag
for sh, hl in ((1, -1), (1, 1), (-1, -1), (-1, 1)):
    cv = tm.ToneCurve(sh, hl)
    x = np.linspace(tm.LOG_FLOOR, 2, 500, dtype=np.float32)
    assert np.all(np.diff(cv(x)) > 0)
print("ok Kurve steigend")
