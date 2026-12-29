"""Grundentwicklung eines RAW nach dem Kamerabild (Fassung 2).

Fast jede RAW-Datei enthält das von der Kamera fertig entwickelte JPG. Es zeigt, was die Kamera aus denselben
Daten gemacht hat: Verzeichnung und dunkle Ecken des Objektivs sind dort schon korrigiert, die Farben sind die
der Kamera. Der Vergleich beider Bilder liefert deshalb für jedes Foto passende Werte, ohne Objektivdatenbank:

  1. Geometrie: Merkmale in beiden Bildern zuordnen, Verzeichnung als Polynom im Bildradius schätzen.
  2. Randabfall: Helligkeit RAW zu Kamerabild je Bildradius, die Tonwertkurve wird dabei herausgerechnet.
  3. Farben: Abweichung je Farbe auf einem Gitter im RGB-Würfel, wo das Foto keine Farben hat, glatt fortgesetzt.

Jeder Schritt prüft sich selbst und entfällt, wenn das Foto dafür zu wenig hergibt.

Koordinaten wie in lens.py: Bildmitte = 0, halbe lange Seite = 1.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

import cv2
import numpy as np

from .tonemap import _enc_lut, _lut16_lin, to_gamut

STRIP = 256
WORK_EDGE = 1500        # lange Kante für die Geometrie
COLOR_EDGE = 640        # … für Randabfall und Farben: Rauschen und kleinste Versätze mitteln sich heraus
GRID = 17               # Stützstellen je Achse des Farbgitters
GREY_PRIOR = 0.004      # Gewicht der Annahme „helles Grau bleibt, wie es ist“ je Stützstelle, als Anteil aller Bildpunkte
GREY_FROM = (0.5, 0.85)  # Helligkeit, ab der sie zu zählen beginnt … voll zählt
_LUMA = np.array([[0.2126, 0.7152, 0.0722]], np.float32)


@dataclass
class Geometry:
    zoom: float = 1.0
    k: tuple = (0.0, 0.0)
    shift: tuple = (0.0, 0.0)
    matches: int = 0


@dataclass
class CamLook:
    """Schätzwerte eines Fotos. None = dieser Schritt entfällt."""
    geometry: Geometry | None = None
    scale: float = 1.0                                 # Kamerabild → Ausgabe (1 = gleicher Ausschnitt)
    vignette: tuple | None = None                      # Aufhellung = 1 + g1 r² + g2 r⁴ (r im aufgenommenen Bild)
    grid: np.ndarray | None = field(default=None, repr=False)  # GRID×GRID×GRID×3, Abweichung je Farbe (sRGB 0…1)


# ---------------------------------------------------------------- Einzelne Fehlpunkte des Sensors

def fix_hot_pixels(raw) -> int:
    """Einzelne leuchtende Punkte in den Sensordaten durch ihre Nachbarn gleicher Farbe ersetzen (vor dem Entwickeln).

    Ein Punkt gilt als Fehler, wenn er alle acht Nachbarn derselben Farbe weit überragt. Licht fällt nie so eng begrenzt
    auf den Sensor; Sterne und Glanzpunkte verteilen sich auf mehrere Pixel und bleiben. Nur Sensoren mit 2×2-Muster."""
    try:
        if raw.raw_pattern is None or raw.raw_pattern.shape != (2, 2) or raw.raw_image_visible.ndim != 2:
            return 0
        img = raw.raw_image_visible
        black = float(np.mean(raw.black_level_per_channel))
        white = float(raw.white_level or 16383)
    except Exception:
        return 0
    ring = np.ones((3, 3), np.uint8)
    ring[1, 1] = 0
    floor = 0.012 * (white - black)
    n = 0
    for y in (0, 1):
        for x in (0, 1):
            p = np.ascontiguousarray(img[y::2, x::2])
            near = cv2.dilate(p, ring)
            hot = p.astype(np.float32) - black > 3.0 * np.maximum(near.astype(np.float32) - black, 0.0) + floor
            hot[0], hot[-1], hot[:, 0], hot[:, -1] = False, False, False, False
            ys, xs = np.nonzero(hot)
            if not len(ys) or len(ys) > p.size // 500:
                continue  # keine - oder so viele, dass es Bildinhalt sein muss
            around = np.stack([p[ys + dy, xs + dx] for dy in (-1, 0, 1) for dx in (-1, 0, 1) if dy or dx])
            img[2 * ys + y, 2 * xs + x] = np.median(around, axis=0).astype(img.dtype)
            n += len(ys)
    return n


# ---------------------------------------------------------------- Geometrie

def _norm(w: int, h: int):
    return max(w, h) / 2.0, (w - 1) / 2.0, (h - 1) / 2.0


def _fit_size(img: np.ndarray, edge: int) -> np.ndarray:
    h, w = img.shape[:2]
    f = edge / max(h, w)
    return img if f >= 1.0 else cv2.resize(img, (round(w * f), round(h * f)), interpolation=cv2.INTER_AREA)


def _maps(g: Geometry, w: int, h: int, y0: int, y1: int, sw: int, sh: int):
    """Für die Ausgabezeilen y0…y1 eines w×h-Bildes: Fundstellen im aufgenommenen Bild sw×sh und dessen Radius²."""
    half, cx, cy = _norm(w, h)
    shalf, scx, scy = _norm(sw, sh)
    x = (np.arange(w, dtype=np.float32) - np.float32(cx)) * np.float32(g.zoom / half)
    y = (np.arange(y0, y1, dtype=np.float32) - np.float32(cy)) * np.float32(g.zoom / half)
    X, Y = np.meshgrid(x, y)
    r2 = X * X + Y * Y
    f = 1.0 + r2 * (np.float32(g.k[0]) + r2 * np.float32(g.k[1]))
    X, Y = X * f + np.float32(g.shift[0]), Y * f + np.float32(g.shift[1])
    return X * np.float32(shalf) + np.float32(scx), Y * np.float32(shalf) + np.float32(scy), X * X + Y * Y


def estimate_geometry(raw_rgb: np.ndarray, cam_rgb: np.ndarray) -> Geometry | None:
    """Abbildung Kamerabild → RAW aus zugeordneten Merkmalen. None: zu wenig Merkmale oder keine saubere Lösung."""
    if max(cam_rgb.shape[:2]) < 900:
        return None
    a, b = _fit_size(raw_rgb, WORK_EDGE), _fit_size(cam_rgb, WORK_EDGE)

    def features(im):
        grey = cv2.createCLAHE(3.0).apply(cv2.cvtColor(im, cv2.COLOR_RGB2GRAY))
        h, w = grey.shape
        sift = cv2.SIFT_create(contrastThreshold=0.02)
        # je Feld gleich viele Merkmale: sonst sammeln sie sich in der Mitte, die über die Ränder nichts sagt
        fields: dict[tuple, list] = {}
        for kp in sift.detect(grey, None):
            fields.setdefault((int(kp.pt[1] * 4 / h), int(kp.pt[0] * 6 / w)), []).append(kp)
        kps = [kp for f in fields.values() for kp in sorted(f, key=lambda q: -q.response)[:150]]
        kps, desc = sift.compute(grey, kps) if kps else ((), None)
        half, cx, cy = _norm(w, h)
        return (np.array([kp.pt for kp in kps], np.float64).reshape(-1, 2) - (cx, cy)) / half, desc

    pa, da = features(a)
    pb, db = features(b)
    if da is None or db is None or len(da) < 50 or len(db) < 50:
        return None
    pairs = cv2.BFMatcher().knnMatch(db, da, k=2)
    good = [m for m, *rest in pairs if rest and m.distance < 0.75 * rest[0].distance]
    if len(good) < 50:
        return None
    q, p = pb[[m.queryIdx for m in good]], pa[[m.trainIdx for m in good]]
    r = np.hypot(q[:, 0], q[:, 1])

    def design(q):
        r2 = (q * q).sum(1)
        A = np.zeros((2 * len(q), 5))
        for i, col in enumerate((np.ones_like(r2), r2, r2 * r2)):
            A[:len(q), i], A[len(q):, i] = q[:, 0] * col, q[:, 1] * col
        A[:len(q), 3], A[len(q):, 4] = 1.0, 1.0
        return A

    A, t = design(q), np.concatenate([p[:, 0], p[:, 1]])
    # Startwert: häufigster Maßstab, dann schrittweise enger
    s0 = float(np.median((p * q).sum(1) / np.maximum((q * q).sum(1), 1e-4)))
    if not 0.4 < s0 < 1.3:
        return None
    x = np.array([s0, 0, 0, 0, 0])
    inl = None
    for tol in (0.06, 0.03, 0.015, 0.006, 0.004, 0.003, 0.003):
        res = A @ x - t
        d = np.hypot(res[:len(q)], res[len(q):])
        inl = d < tol
        if inl.sum() < 40:
            return None
        ii = np.concatenate([inl, inl])
        # Außen liegen weniger Merkmale, dort entscheidet sich aber die Verzeichnung
        wgt = np.sqrt(np.concatenate([0.3 + r[inl], 0.3 + r[inl]]))
        x = np.linalg.lstsq(A[ii] * wgt[:, None], t[ii] * wgt, rcond=None)[0]
    b0, b1, b2, sx, sy = x
    edge = (b0 + b1 + b2) / b0
    if inl.sum() < 60 or (r[inl] > 0.85).sum() < 12 or not 0.4 < b0 < 1.3 or not 0.75 < edge < 1.25 or math.hypot(sx, sy) > 0.05:
        return None
    # Umkehrbar bis in die Ecken?
    rr = np.linspace(0.0, 1.21, 60)
    if np.any(b0 + 3 * b1 * rr ** 2 + 5 * b2 * rr ** 4 <= 0.2 * b0):
        return None
    return Geometry(float(b0), (float(b1 / b0 ** 3), float(b2 / b0 ** 5)), (float(sx), float(sy)), int(inl.sum()))


def _output_zoom(g: Geometry, w: int, h: int, same_shape: bool) -> Geometry:
    """Ausschnitt der Ausgabe: wie im Kamerabild. Hat das Kamerabild ein anderes Seitenverhältnis (16:9, Quadrat),
    bleibt der ganze Bereich des RAW erhalten, so weit er ohne leere Ecken reicht."""
    from .lens import zoom_for
    full = zoom_for([g.k[0], g.k[1], 0.0], w, h)
    z = g.zoom if same_shape and g.zoom <= full * 1.012 and g.zoom > 0.8 * full else full
    return Geometry(z, g.k, g.shift if same_shape else (0.0, 0.0), g.matches)


def warp16(img: np.ndarray, g: Geometry) -> np.ndarray:
    """Entzerrt ein RGB-Bild (uint8/uint16) in place; zusätzlicher Speicher: ein Kanal."""
    h, w = img.shape[:2]
    for c in range(3):
        src = np.ascontiguousarray(img[..., c]).copy()
        for y0 in range(0, h, STRIP):
            y1 = min(h, y0 + STRIP)
            mx, my, _ = _maps(g, w, h, y0, y1, w, h)
            img[y0:y1, :, c] = cv2.remap(src, mx, my, cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    return img


# ---------------------------------------------------------------- Randabfall

def estimate_vignette(raw_lin: np.ndarray, cam_u8: np.ndarray, r2: np.ndarray) -> tuple | None:
    """Aufhellung zum Rand hin, die die Kamera angewendet hat. raw_lin und cam_u8 deckungsgleich, r2 = Radius² im RAW.

    Kamerahelligkeit = Kurve(RAW · Aufhellung(r)). Die Kurve kommt aus der Bildmitte, die Aufhellung aus dem Rest;
    zwei Durchgänge, weil die Mitte selbst schon etwas aufgehellt ist."""
    yr = np.maximum((raw_lin.reshape(-1, 3) @ _LUMA[0]), 1e-6)
    yc = cam_u8.reshape(-1, 3).astype(np.float32) @ _LUMA[0] / 255.0
    r2 = r2.reshape(-1)
    ok = (yc > 0.10) & (yc < 0.86) & (cam_u8.reshape(-1, 3).max(1) < 250) & (raw_lin.reshape(-1, 3).max(1) < 0.9)
    lr, yc, r2 = np.log2(yr[ok]), yc[ok], r2[ok]
    if len(lr) < 4000:
        return None
    bins = np.linspace(0.10, 0.86, 39)
    b = np.digitize(yc, bins) - 1
    g = np.zeros(2)
    for _ in range(6):
        fix = np.log2(1.0 + g[0] * r2 + g[1] * r2 * r2)
        inner = r2 < 0.30
        x = lr + fix
        # Kurve umgekehrt: welche RAW-Helligkeit gehört in der Bildmitte zu dieser Kamerahelligkeit?
        inv = np.array([np.median(x[inner & (b == i)]) if (inner & (b == i)).sum() > 40 else np.nan for i in range(38)])
        have = ~np.isnan(inv)
        if have.sum() < 8:
            return None
        want = inv[b] - lr                      # nötige Aufhellung in Blendenstufen
        sel = ~np.isnan(want)
        edges = np.linspace(0.0, 1.44, 25)
        ring = np.digitize(r2, edges) - 1
        rs, vs, ws = [], [], []
        for i in range(24):
            m = sel & (ring == i)
            n = int(m.sum())
            if n > 60:
                rs.append(float(r2[m].mean())); vs.append(2.0 ** float(np.median(want[m])) - 1.0); ws.append(min(n, 3000) ** 0.5)
        rs, vs, ws = np.array(rs), np.array(vs), np.array(ws)
        if len(rs) < 8 or rs.max() < 0.9:
            return None
        A = np.stack([rs, rs * rs], 1) * ws[:, None]
        # leicht zur Null gezogen: lokale Tonwertanpassungen der Kamera sollen kein Randabfall werden
        A = np.concatenate([A, np.eye(2) * 0.08 * ws.sum() / len(ws)])
        g_new = np.linalg.lstsq(A, np.concatenate([vs * ws, [0.0, 0.0]]), rcond=None)[0]
        t = np.linspace(0.0, 1.44, 40)
        curve = g_new[0] * t + g_new[1] * t * t
        if curve.min() < -0.03 or curve.max() > 3.0:
            # kein Verlauf wie bei einem Objektiv → nur den gutartigen Teil nehmen
            g1 = float(np.sum(ws * ws * rs * vs) / np.sum(ws * ws * rs * rs))
            g_new = np.array([min(max(g1, 0.0), 1.5), 0.0])
        if np.abs(g_new - g).max() < 0.004:
            g = g_new
            break
        g = g_new
    end = g[0] * 1.44 + g[1] * 1.44 ** 2
    return (float(g[0]), float(g[1])) if end > 0.04 else None


VIGNETTE_ROLL = 2.5   # Aufhellen der Ränder läuft vor Weiß aus: Hochzahl der Auslaufkurve (kleiner = früher und sanfter) …
VIGNETTE_KNEE = 0.3   # … und der kleinste Anteil von Weiß, ab dem sie einsetzt


def _brighten(img16: np.ndarray, g: Geometry | None, v: tuple, y0: int, y1: int) -> np.ndarray:
    """Zeilen y0…y1 linear und zum Rand hin aufgehellt, ohne dass etwas über Weiß hinausreicht.

    Eine helle Fläche in der Ecke (Tischplatte unter einer Lampe, Himmel an der Sonne) läge nach dem Aufhellen über Weiß.
    Abgeschnitten wäre sie eine weiße Platte mit Rand, auch wo der Sensor noch Abstufungen aufgezeichnet hat. Vor Weiß
    läuft die Aufhellung deshalb aus (je stärker sie ist, desto früher): Was vorher Weiß war, bleibt Weiß, alles darunter behält seine Reihenfolge und seine
    Farbe (der hellste Kanal folgt der Kurve, die anderen im selben Verhältnis). Ohne Aufhellung ändert sich nichts."""
    h, w = img16.shape[:2]
    _, _, r2 = _maps(g or Geometry(), w, h, y0, y1, w, h)
    gain = (1.0 + r2 * (np.float32(v[0]) + r2 * np.float32(v[1]))).astype(np.float32)
    lin = _lut16_lin()[img16[y0:y1]]
    top = np.maximum(np.maximum(lin[..., 0], lin[..., 1]), lin[..., 2])
    knee = np.clip((np.float32(VIGNETTE_ROLL) - gain) / np.float32(VIGNETTE_ROLL - 1.0), np.float32(VIGNETTE_KNEE), 1.0)
    over = (top * gain > knee) & (gain > 1.0)
    if over.any():
        k = knee[over]
        span = gain[over] - k                                    # so weit reichte Weiß nach dem Aufhellen über das Knie
        t = np.clip((top[over] * gain[over] - k) / span, 0.0, 1.0)
        gain[over] = (k + (1.0 - k) * (1.0 - (1.0 - t) ** (span / (1.0 - k)))) / top[over]
    return lin * gain[..., None]


def devignette16(img16: np.ndarray, g: Geometry | None, v: tuple) -> np.ndarray:
    """Hellt die Ränder eines (schon entzerrten) 16-Bit-Bildes in place auf (sRGB oder Farben des Sensors)."""
    for y0 in range(0, img16.shape[0], STRIP):
        y1 = min(img16.shape[0], y0 + STRIP)
        img16[y0:y1] = (_enc_lut(to_gamut(_brighten(img16, g, v, y0, y1))) * 65535.0 + 0.5).astype(np.uint16)
    return img16


# ---------------------------------------------------------------- Farben

def estimate_grid(base: np.ndarray, cam: np.ndarray) -> np.ndarray | None:
    """Abweichung Kamerabild − eigene Entwicklung auf dem Farbgitter. base, cam: deckungsgleich, float 0…1."""
    x, y = base.reshape(-1, 3), cam.reshape(-1, 3)

    def chroma(a):
        return float(np.mean(a.max(1) - a.min(1)))
    if chroma(x) > 0.03 and chroma(y) < 0.25 * chroma(x):
        return None  # Schwarzweiß-Einstellung der Kamera: das RAW behält seine Farben
    # Ausgebrannt in nur einem der beiden Bilder sagt nichts über die Farbe. In beiden (kräftige helle Farbe, deren hellster
    # Kanal hier wie dort an Weiß stößt: Kerzenschein, Himmel) zählt die Stelle mit: Sonst bekäme sie die Abweichung der
    # dunkleren Nachbarfarben, und deren hellster Kanal liegt im Kamerabild meist tiefer - Gelb bekäme einen Grünstich.
    burnt_x, burnt_y = x.max(1) >= 0.985, y.max(1) >= 0.995
    ok = burnt_x == burnt_y
    x, y = x[ok], y[ok]
    if len(x) < 5000:
        return None
    # Ausreißer (Kanten, Bewegtes, stark entrauschte Stellen) weniger zählen
    d = y - x
    wgt = 1.0 / (1.0 + (np.abs(d).max(1) / 0.18) ** 4)
    num = np.zeros((GRID ** 3, 3), np.float64)
    den = np.zeros(GRID ** 3, np.float64)
    pos = x * (GRID - 1)
    i0 = np.minimum(pos.astype(np.int32), GRID - 2)
    fr = pos - i0
    for c in range(8):
        o = np.array([(c >> 2) & 1, (c >> 1) & 1, c & 1])
        w = np.prod(np.where(o, fr, 1.0 - fr), axis=1) * wgt
        idx = ((i0[:, 0] + o[0]) * GRID + i0[:, 1] + o[1]) * GRID + i0[:, 2] + o[2]
        den += np.bincount(idx, w, GRID ** 3)
        for k in range(3):
            num[:, k] += np.bincount(idx, w * d[:, k], GRID ** 3)
    num, den = num.reshape(GRID, GRID, GRID, 3), den.reshape(GRID, GRID, GRID)
    total = den.sum()
    # Von grob nach fein: Wo Daten liegen, zählt die nächste Umgebung, sonst die weitere, weit weg von allem nichts mehr
    def solve(den):
        grid = np.zeros_like(num)
        for sigma, need in ((6.0, 2e-3), (3.0, 1e-3), (1.6, 6e-4), (0.9, 5e-4)):
            n, w = _blur3(num, sigma), _blur3(den[..., None], sigma)
            a = w / (w + need * total * _peak(sigma))
            grid = grid + (n / np.maximum(w, 1e-12) - grid) * a
        return grid
    seen = solve(den)
    # Helles Grau und Weiß: Dort landen ausgebrannte Stellen, und gerade sie zählen oben nicht mit. Ohne Daten bekämen sie die
    # Abweichung der nächsten Farben des Fotos - neben einem warmen Abendhimmel also einen kühlen Stich, weil die Kamera helles
    # Orange blasser zeigt. Angenommen wird deshalb: Helles Grau behält seinen Farbton. Zeigt das Foto dort etwas anderes,
    # überwiegt das Foto. Die Helligkeit bleibt, wie das Foto sie ergibt.
    i = np.arange(GRID)
    t = np.clip((i / (GRID - 1) - GREY_FROM[0]) / (GREY_FROM[1] - GREY_FROM[0]), 0.0, 1.0)
    held = den.copy()
    held[i, i, i] += GREY_PRIOR * total * t * t * (3.0 - 2.0 * t)
    grid = solve(held)
    grid += ((seen - grid) @ _LUMA[0].astype(np.float64))[..., None]
    grid[-1, -1, -1] = 0.0  # Weiß bleibt genau Weiß
    return grid.astype(np.float32)


def _kernel(sigma: float) -> np.ndarray:
    r = int(math.ceil(3 * sigma))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    return k / k.sum()


def _peak(sigma: float) -> float:
    return float(_kernel(sigma).max() ** 3)


def _blur3(v: np.ndarray, sigma: float) -> np.ndarray:
    k = _kernel(sigma)
    for ax in range(3):
        v = np.apply_along_axis(lambda m: np.convolve(m, k, "full")[len(k) // 2:len(k) // 2 + GRID], ax, v)
    return v


def apply_grid(rgb: np.ndarray, grid: np.ndarray) -> np.ndarray:
    """Farbabweichung des Gitters auf float-RGB 0…1 (H×W×3) anwenden, trilinear; schreibt in rgb."""
    n = GRID
    # Gitter als Bild: Rot wählt die Scheibe (n Zeilen je Stufe), darin Grün nach unten und Blau nach rechts
    sheet = grid.reshape(n * n, n, 3)
    r = rgb[..., 0] * np.float32(n - 1)
    lo = np.clip(np.floor(r), 0, n - 2)
    f = (r - lo)[..., None]
    gy = np.clip(rgb[..., 1], 0.0, 1.0) * np.float32(n - 1)
    bx = np.clip(rgb[..., 2], 0.0, 1.0) * np.float32(n - 1)
    a = _bilinear(sheet, lo, gy, bx)
    b = _bilinear(sheet, lo + 1, gy, bx)
    rgb += a + (b - a) * f
    return np.clip(rgb, 0.0, 1.0, out=rgb)


def _bilinear(sheet, plane, gy, bx):
    return cv2.remap(sheet, bx.astype(np.float32), (plane * np.float32(GRID) + gy).astype(np.float32), cv2.INTER_LINEAR,
                     borderMode=cv2.BORDER_REPLICATE)


# ---------------------------------------------------------------- Alles zusammen

def estimate_optics(half16: np.ndarray, preview: np.ndarray, cam: np.ndarray) -> CamLook:
    """Geometrie und Randabfall. half16: Entwicklung in halber Auflösung (16 Bit), preview: dieselbe in 8 Bit und
    ungefähr so hell wie das Kamerabild, cam: Kamerabild (aufrecht)."""
    look = CamLook()
    h, w = half16.shape[:2]
    ch, cw = cam.shape[:2]
    if (h > w) != (ch > cw) and abs(ch / cw - 1) > 0.02:
        return look  # Ausrichtung passt nicht zusammen
    g = estimate_geometry(preview, cam)
    same = abs((w / h) / (cw / ch) - 1.0) < 0.02
    if g is None:
        if not same:
            return look
        g_cmp = Geometry()
    else:
        g_cmp = g
        look.geometry = _output_zoom(g, w, h, same)
        look.scale = g.zoom / look.geometry.zoom
    small = _fit_size(cam, COLOR_EDGE)
    sh, sw = small.shape[:2]
    src = _fit_size(half16, COLOR_EDGE * 2)
    mx, my, r2 = _maps(g_cmp, sw, sh, 0, sh, src.shape[1], src.shape[0])
    lin = cv2.remap(cv2.blur(_lut16_lin()[src], (3, 3)), mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    look.vignette = estimate_vignette(cv2.blur(lin, (5, 5)), cv2.blur(small, (5, 5)), r2)
    return look


def aligned(look: CamLook, base: np.ndarray, cam: np.ndarray) -> tuple[np.ndarray, np.ndarray] | None:
    """Entzerrtes Bild und Kamerabild klein und deckungsgleich für den Farbvergleich. None: Lage unbekannt."""
    b = _fit_size(cam, COLOR_EDGE)
    h, w = b.shape[:2]
    a = _fit_size(base, COLOR_EDGE)
    if (a.shape[0] > a.shape[1]) != (h > w) and abs(h / w - 1) > 0.02:
        return None
    if look.geometry is None:
        if abs((a.shape[1] / a.shape[0]) / (w / h) - 1.0) > 0.02:
            return None
        s = 1.0
    else:
        s = look.scale
    mx, my, _ = _maps(Geometry(s), w, h, 0, h, a.shape[1], a.shape[0])
    a = cv2.remap(cv2.blur(a, (3, 3)), mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    return a, cv2.blur(b, (3, 3))
