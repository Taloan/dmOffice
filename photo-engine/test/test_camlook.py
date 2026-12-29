"""Grundentwicklung nach dem Kamerabild: bekannte Verzeichnung, Randabfall und Farben müssen zurückkommen."""
import os
import sys

import cv2
import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from engine import camlook as cl  # noqa: E402
from engine import rawio  # noqa: E402
from engine import tonemap as tm  # noqa: E402

W, H = 1500, 1000
rng = np.random.default_rng(3)


def picture():
    """Bunte Flächen verschiedener Größe über einem Verlauf: genug Merkmale bis in die Ecken."""
    im = np.dstack([np.tile(np.linspace(60, 190, W), (H, 1)), np.tile(np.linspace(170, 70, H)[:, None], (1, W)), np.full((H, W), 120.0)]).astype(np.uint8)
    for _ in range(1500):
        c = tuple(int(x) for x in rng.integers(20, 225, 3))
        x, y, r = int(rng.integers(0, W)), int(rng.integers(0, H)), int(rng.integers(6, 34))
        if rng.random() < 0.5:
            cv2.circle(im, (x, y), r, c, -1, cv2.LINE_AA)
        else:
            cv2.rectangle(im, (x, y), (x + r, y + int(rng.integers(6, 40))), c, -1)
    return cv2.GaussianBlur(im, (0, 0), 0.8)


flat = picture()                                    # so sieht es ohne Objektivfehler aus
G = cl.Geometry(0.92, (0.05, 0.01), (0.0, 0.0))     # Kamerabild → aufgenommenes Bild
V = (0.25, 0.10)

# Aufgenommenes Bild: aus dem fehlerfreien durch die umgekehrte Abbildung, dazu dunkle Ecken
gx, gy, _ = cl._maps(G, W, H, 0, H, W, H)
inv_x, inv_y = np.meshgrid(np.arange(W, dtype=np.float32), np.arange(H, dtype=np.float32))
tx, ty = inv_x.copy(), inv_y.copy()
for _ in range(25):                                 # Festpunkt: gx(inv) = Ziel
    ex = cv2.remap(gx, inv_x, inv_y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE) - tx
    ey = cv2.remap(gy, inv_x, inv_y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE) - ty
    inv_x, inv_y = inv_x - ex, inv_y - ey
seen = cv2.remap(flat, inv_x, inv_y, cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
half, cx, cy = cl._norm(W, H)
xx, yy = np.meshgrid((np.arange(W) - cx) / half, (np.arange(H) - cy) / half)
r2 = (xx ** 2 + yy ** 2).astype(np.float32)
dark = tm._lut16_lin()[(seen.astype(np.uint16) * 257)] / (1 + V[0] * r2 + V[1] * r2 * r2)[..., None]
raw16 = (tm._enc(dark) * 65535 + 0.5).astype(np.uint16)


def camera_colors(a):
    """Farben „der Kamera“: kräftiger, Rot etwas ins Orange."""
    f = a.astype(np.float32) / 255
    y = (f @ np.array([0.2126, 0.7152, 0.0722], np.float32))[..., None]
    f = y + (f - y) * 1.3
    f[..., 1] += 0.05 * np.clip(f[..., 0] - f[..., 2], 0, 1)
    return (np.clip(f, 0, 1) * 255 + 0.5).astype(np.uint8)


cam = camera_colors(flat)
preview = (raw16 >> 8).astype(np.uint8)
look = cl.estimate_optics(raw16, preview, cam)
g = look.geometry
assert g is not None and abs(g.zoom - 0.92) < 0.003, g
for r in (0.4, 0.8, 1.1):
    want = r * 0.92 * (1 + 0.05 * (r * .92) ** 2 + 0.01 * (r * .92) ** 4)
    got = r * g.zoom * (1 + g.k[0] * (r * g.zoom) ** 2 + g.k[1] * (r * g.zoom) ** 4)
    assert abs(want - got) < 0.0015, (r, want, got)
print("ok Verzeichnung", g)

assert look.vignette is not None
for x in (0.5, 1.0, 1.3):
    want, got = 1 + V[0] * x + V[1] * x * x, 1 + look.vignette[0] * x + look.vignette[1] * x * x
    assert abs(want - got) < 0.09, (x, want, got)
print("ok Randabfall", look.vignette)

fixed = rawio._optics16(raw16.copy(), look)
lut = rawio._tone_lut(fixed, cam)
a, b = cl.aligned(look, tm.Scene(fixed, lut).image(), cam)
look.grid = cl.estimate_grid(a / np.float32(255), b / np.float32(255))
done = tm.Scene(fixed, lut, look.grid).image()
inner = np.s_[60:-60, 60:-60]


def diff(p, q):
    return float(np.abs(cv2.blur(p, (7, 7))[inner].astype(int) - cv2.blur(q, (7, 7))[inner].astype(int)).mean())


assert diff(done, cam) < 5 < 9 < diff(preview, cam), (diff(done, cam), diff(preview, cam))
print("ok Farben", round(diff(done, cam), 2), "statt", round(diff(preview, cam), 2))

# Wiedergabe über die Szenendaten ergibt dasselbe Grundbild
sc = tm.Scene(fixed, lut, look.grid)
assert np.abs((sc.display(sc.lin_rows()) * 255 + 0.5).astype(int) - done.astype(int)).max() <= 2

# Randaufhellung: Ein heller Abendhimmel wird dabei blasser und nicht gelb (Grün holt Rot nicht ein)
sky = np.empty((200, 300, 3), np.uint16)
sky[:] = (tm._enc(np.array([0.95, 0.70, 0.38], np.float32)) * 65535 + 0.5).astype(np.uint16)
lit = tm._lut16_lin()[cl.devignette16(sky, None, (0.6, 0.2))]
warm = (lit[..., 0] - lit[..., 1]) / np.maximum(lit[..., 0] - lit[..., 2], 1e-4)
warm = warm[lit[..., 0] - lit[..., 2] > 0.1]   # 0,44 im Orange, 0 im Gelb
assert lit.max() <= 1.0 and np.abs(warm - 0.439).max() < 0.02, (warm.min(), warm.max())
print("ok Randaufhellung im Abendhimmel")

# Helles Grau ohne Vorbild im Foto: Ein Abendfoto hat nur warme helle Farben, die Kamera zeigt sie blasser. Daraus darf für
# Grau und Weiß (dort landen ausgebrannte Lichtquellen) kein kühler Stich werden.
n = 60000
level = rng.uniform(0.25, 0.98, n).astype(np.float32)
warm_px = np.stack([level, level * rng.uniform(0.70, 0.92, n), level * rng.uniform(0.40, 0.75, n)], 1).astype(np.float32)
ym = (warm_px @ np.array([0.2126, 0.7152, 0.0722], np.float32))[:, None]
paler = ym + (warm_px - ym) * (1.0 - 0.45 * level[:, None] ** 2)   # je heller, desto blasser
evening = cl.estimate_grid(warm_px.reshape(-1, 1, 3), paler.reshape(-1, 1, 3))
greys = np.repeat(np.linspace(0.8, 1.0, 21, dtype=np.float32)[:, None], 3, 1)[None]
shown = cl.apply_grid(greys.copy(), evening)[0] * 255
cast = float((shown.max(1) - shown.min(1)).max())
assert cast < 4.0, cast   # ohne die Annahme: 29
assert np.array_equal(shown[-1], [255, 255, 255]), shown[-1]
# … die warmen Farben selbst folgen weiter der Kamera
some = warm_px[level > 0.8][:2000].reshape(-1, 1, 3)
got = cl.apply_grid(some.copy(), evening)
want = paler[level > 0.8][:2000].reshape(-1, 1, 3)
assert np.abs(got - want).mean() * 255 < 0.35 * np.abs(some - want).mean() * 255, (np.abs(got - want).mean() * 255, np.abs(some - want).mean() * 255)
print("ok helles Grau ohne Stich", round(cast, 2))

# Kräftiges helles Gelb, dessen Rot hier wie im Kamerabild an Weiß stößt (Kerzenschein): Rot bleibt dort. Zählten solche
# Stellen nicht mit, bekämen sie die Abweichung der dunkleren Nachbarn, deren Rot die Kamera tiefer zeigt - ein Grünstich.
level = rng.uniform(0.55, 1.25, n).astype(np.float32)
ours = np.clip(np.stack([level, level * 0.92, level * 0.55], 1), 0, 1).astype(np.float32)
theirs = np.clip(np.stack([level * 0.93, level * 0.92, level * 0.66], 1), 0, 1).astype(np.float32)
glow = cl.estimate_grid(ours.reshape(-1, 1, 3), theirs.reshape(-1, 1, 3))
bright = np.array([[[1.0, 0.99, 0.60]], [[1.0, 0.95, 0.57]]], np.float32)
red = float(cl.apply_grid(bright.copy(), glow)[..., 0].min())
assert red > 0.975, red
print("ok kräftiges Gelb an Weiß ohne Grünstich", round(red, 3))

# Heller blauer Himmel, dessen Blau hier wie im Kamerabild an Weiß stößt: Die Kamera zeigt ihn dort weniger türkis (mehr Rot)
# als die eigene Wiedergabe, darunter gleich. Das Gitter lernt es von diesen Stellen; ohne sie bliebe der Himmel, wie er ist.
level = rng.uniform(0.55, 1.3, n).astype(np.float32)
ours = np.clip(np.stack([level * 0.78, level * 0.93, level], 1), 0, 1).astype(np.float32)
theirs = ours.copy()
theirs[:, 0] += 0.08 * np.clip((level - 1.0) / 0.1, 0, 1)
sky_grid = cl.estimate_grid(ours.reshape(-1, 1, 3), theirs.reshape(-1, 1, 3))
blue = np.array([[[0.92, 0.99, 1.0]], [[0.95, 1.0, 1.0]]], np.float32)   # so gibt die eigene Wiedergabe das Blau über Weiß
red = float((cl.apply_grid(blue.copy(), sky_grid) - blue)[..., 0].min())
assert red > 0.03, red   # ohne diese Stellen: 0
print("ok heller Himmel an Weiß folgt der Kamera", round(red, 3))

# Randaufhellung schiebt nichts über Weiß hinaus: Eine helle Fläche in der Ecke behält ihre Abstufung, Weiß bleibt Weiß,
# und was weit unter Weiß bleibt, wird genau so aufgehellt wie verlangt
ramp = np.concatenate([np.full(150, 0.12, np.float32), np.linspace(0.30, 1.0, 150, dtype=np.float32)])   # Mitte … Ecke
tone = np.array([1.0, 0.8, 0.5], np.float32)
corner = (tm._enc(ramp[None, :, None] * tone) * 65535 + 0.5).astype(np.uint16).repeat(8, 0)
dark = np.full_like(corner, (tm._enc(np.array([0.05], np.float32)) * 65535 + 0.5).astype(np.uint16)[0])
gain = tm._lut16_lin()[cl.devignette16(dark.copy(), None, (0.6, 0.2))][0, :, 0] / tm._lut16_lin()[dark][0, :, 0]
before = tm._lut16_lin()[corner][0]
after = tm._lut16_lin()[cl.devignette16(corner.copy(), None, (0.6, 0.2))][0]
assert gain[-1] > 1.5, gain[-1]
low = before[:, 0] * gain < 0.3
assert low.sum() > 50 and np.abs(after[low, 0] / before[low, 0] / gain[low] - 1).max() < 0.02
at = lambda v: after[int(np.searchsorted(before[:, 0], v)), 0]
assert np.diff(after[150:, 0]).min() >= 0 and at(0.92) - at(0.72) > 0.03, at(0.92) - at(0.72)   # über Weiß geschoben und abgeschnitten: 0
assert after[-1, 0] > 0.995 and after.max() <= 1.0
assert np.abs(after[:, 2] / after[:, 0] - tone[2]).max() < 0.02                              # die Farbe bleibt
print("ok Randaufhellung behält Abstufung")

# Schwarzweiß-Einstellung der Kamera: Farben des RAW bleiben
grey = np.repeat(cv2.cvtColor(flat, cv2.COLOR_RGB2GRAY)[..., None], 3, 2)
assert cl.estimate_grid(flat.reshape(-1, 1, 3) / np.float32(255), grey.reshape(-1, 1, 3) / np.float32(255)) is None

# Gar kein passendes Kamerabild: nichts verzerren
other = rng.integers(0, 255, (1000, 1500, 3)).astype(np.uint8)
assert cl.estimate_optics(raw16, preview, other).geometry is None
print("ok ohne verwertbares Kamerabild")


class FakeRaw:
    raw_pattern = np.array([[0, 1], [3, 2]])
    black_level_per_channel = [1000] * 4
    white_level = 16000

    def __init__(self, a):
        self.raw_image_visible = a


s = rng.normal(2000, 60, (400, 600)).astype(np.uint16)
s[101, 203], s[300, 40] = 14000, 9000      # einzelne Fehlpunkte
s[200:206, 300:306] = 15000                # Licht auf mehreren Pixeln bleibt
assert cl.fix_hot_pixels(FakeRaw(s)) == 2
assert s[101, 203] < 2500 and s[300, 40] < 2500 and s[202, 302] == 15000
print("ok Fehlpunkte")
