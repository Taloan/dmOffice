"""Porträt-Retusche: Augenringe aufhellen, Makel entfernen, Haut glätten.

Alles lokal mit OpenCV: YuNet findet Gesichter samt fünf Punkten (Augen, Nase, Mundwinkel),
daraus entstehen je Gesicht die Masken (Haut, Bereich unter den Augen). Keine Pixel aus dem
Netz, keine weiteren Modelle. Alle Größen hängen am Augenabstand, damit Vorschau und
Vollauflösung gleich aussehen.

Werte je Regler 0–100 (0 = aus):
  undereye  Augenringe aufhellen und den bläulichen Ton angleichen
  blemish   kleine dunkle oder rote Flecken auf der Haut entfernen
  smooth    Haut glätten (mittlere Frequenzen dämpfen, feine Struktur bleibt teilweise)
"""

from __future__ import annotations

import threading

import cv2
import numpy as np

from .metrics import MODEL_DIR, YUNET_FILE

KEYS = ("undereye", "blemish", "smooth")
DETECT_EDGES = (1600, 640)   # Gesichtssuche auf verkleinerten Fassungen
MIN_SCORE = 0.7
MIN_EYE_DIST = 12.0    # Pixel im Originalbild; kleinere Gesichter lohnen keine Retusche

_LOCK = threading.Lock()
_DET: dict = {}


def sanitize(data) -> dict | None:
    """{undereye, blemish, smooth} auf 0–100 klemmen; None, wenn alles aus ist."""
    if not isinstance(data, dict):
        return None
    out = {}
    for k in KEYS:
        try:
            v = float(data.get(k, 0) or 0)
        except (TypeError, ValueError):
            v = 0.0
        if v != v:
            v = 0.0
        v = int(round(max(0.0, min(100.0, v))))
        if v:
            out[k] = v
    return out or None


def available() -> bool:
    return (MODEL_DIR / YUNET_FILE).is_file() and hasattr(cv2, "FaceDetectorYN")


# ---------------------------------------------------------------- Gesichter

def _detect(rgb: np.ndarray, edge: int) -> list[tuple[float, np.ndarray, np.ndarray]]:
    """YuNet auf einer verkleinerten Fassung: (Score, Rahmen, fünf Punkte) in Pixeln des Originals."""
    h, w = rgb.shape[:2]
    f = min(1.0, edge / max(h, w))
    small = rgb if f == 1.0 else cv2.resize(rgb, (round(w * f), round(h * f)), interpolation=cv2.INTER_AREA)
    sh, sw = small.shape[:2]
    bgr = cv2.cvtColor(small, cv2.COLOR_RGB2BGR)
    with _LOCK:
        det = _DET.get("det")
        if det is None:
            det = cv2.FaceDetectorYN.create(str(MODEL_DIR / YUNET_FILE), "", (sw, sh), MIN_SCORE, 0.3, 50)
            _DET["det"] = det
        det.setInputSize((sw, sh))
        found = det.detect(bgr)[1]
    return [(float(d[14]), np.array(d[0:4], np.float32) / f, np.array(d[4:14], np.float32).reshape(5, 2) / f)
            for d in (found if found is not None else []) if float(d[14]) >= MIN_SCORE]


def _iou(a: np.ndarray, b: np.ndarray) -> float:
    x0, y0 = max(a[0], b[0]), max(a[1], b[1])
    x1, y1 = min(a[0] + a[2], b[0] + b[2]), min(a[1] + a[3], b[1] + b[3])
    inter = max(0.0, x1 - x0) * max(0.0, y1 - y0)
    return float(inter / max(1e-6, a[2] * a[3] + b[2] * b[3] - inter))


def find_faces(rgb: np.ndarray) -> list[dict]:
    """Gesichter im aufrechten Bild: Rahmen und Punkte in Pixeln des übergebenen Bildes.
    Zwei Suchgrößen: YuNet findet kleine Gesichter nur im großen Bild, bildfüllende nur im kleinen."""
    if not available():
        return []
    hits: list[tuple[float, np.ndarray, np.ndarray]] = []
    for edge in DETECT_EDGES:
        for hit in _detect(rgb, edge):
            same = next((i for i, h in enumerate(hits) if _iou(h[1], hit[1]) > 0.4), None)
            if same is None:
                hits.append(hit)
            elif hit[0] > hits[same][0]:
                hits[same] = hit
    faces = []
    for _, box, pts in hits:
        # YuNet: 0 = rechtes Auge (links im Bild), 1 = linkes Auge, 2 = Nase, 3/4 = Mundwinkel
        eye_a, eye_b = pts[0], pts[1]
        dist = float(np.linalg.norm(eye_b - eye_a))
        if dist < MIN_EYE_DIST:
            continue
        faces.append({"box": box, "eyes": (eye_a, eye_b), "nose": pts[2], "mouth": (pts[3], pts[4]), "d": dist})
    return faces


# ---------------------------------------------------------------- Masken

def _ellipse(mask: np.ndarray, center, axes, angle: float, value: float) -> None:
    c = (int(round(center[0])), int(round(center[1])))
    a = (max(1, int(round(axes[0]))), max(1, int(round(axes[1]))))
    cv2.ellipse(mask, c, a, angle, 0, 360, float(value), -1, cv2.LINE_AA)


def _odd(n: float) -> int:
    n = max(3, int(round(n)))
    return n if n % 2 else n + 1


class _Face:
    """Ein Gesicht im Ausschnitt (ROI) mit den Masken, die die Werkzeuge brauchen."""

    def __init__(self, img: np.ndarray, face: dict, *, masks: bool = True, whole: bool = False):
        h, w = img.shape[:2]
        d = face["d"]
        ea, eb = face["eyes"]
        mid_eyes = (ea + eb) / 2
        mouth = (face["mouth"][0] + face["mouth"][1]) / 2
        # Neigung des Kopfes aus der Augenlinie
        self.angle = float(np.degrees(np.arctan2(eb[1] - ea[1], eb[0] - ea[0])))
        up = np.array([np.sin(np.radians(self.angle)), -np.cos(np.radians(self.angle))], np.float32)  # Richtung Stirn
        # Oval von der Stirn (knapp über den Brauen, Haaransatz bleibt draußen) bis zum Kinn
        center = mid_eyes + (mouth - mid_eyes) * 0.6
        half_w, half_h = 1.12 * d, 1.45 * d
        if whole:  # img ist schon der Ausschnitt
            x0, y0, x1, y1 = 0, 0, w, h
        else:
            x0 = int(max(0, center[0] - 1.6 * d)); x1 = int(min(w, center[0] + 1.6 * d))
            y0 = int(max(0, center[1] - 2.1 * d)); y1 = int(min(h, center[1] + 2.0 * d))
        self.roi = (y0, y1, x0, x1)
        self.d = d
        o = np.array([x0, y0], np.float32)
        self.eyes = (ea - o, eb - o)
        self.mouth_pts = (face["mouth"][0] - o, face["mouth"][1] - o)
        self.nose = face["nose"] - o
        self.up = up
        self._center, self._half = center - o, (half_w, half_h)
        if masks:
            self.build(img)

    def build(self, img: np.ndarray) -> None:
        """Masken: Gesichtsoval ohne Augen, Brauen, Mund, Nasenlöcher; dazu die Hautfarbe der Wangen."""
        y0, y1, x0, x1 = self.roi
        d, up = self.d, self.up
        center, (half_w, half_h) = self._center, self._half
        o = np.zeros(2, np.float32)
        rh, rw = y1 - y0, x1 - x0

        # Gesichtsoval
        oval = np.zeros((rh, rw), np.float32)
        _ellipse(oval, center - o, (half_w, half_h), self.angle, 1.0)
        # Augen, Brauen, Mund und Nasenlöcher aussparen
        holes = np.zeros((rh, rw), np.float32)
        for e in self.eyes:
            _ellipse(holes, e, (0.30 * d, 0.16 * d), self.angle, 1.0)
            _ellipse(holes, e + up * 0.38 * d, (0.42 * d, 0.16 * d), self.angle, 1.0)  # Braue
        m0, m1 = self.mouth_pts
        mc = (m0 + m1) / 2
        _ellipse(holes, mc, (0.5 * float(np.linalg.norm(m1 - m0)) + 0.12 * d, 0.22 * d), self.angle, 1.0)
        _ellipse(holes, self.nose - up * 0.08 * d, (0.26 * d, 0.12 * d), self.angle, 1.0)  # Nasenlöcher
        geo = np.clip(oval - holes, 0.0, 1.0)

        # Hautfarbe aus den Wangen (unter den Augen, neben der Nase)
        crop = img[y0:y1, x0:x1]
        ycc = cv2.cvtColor(crop, cv2.COLOR_RGB2YCrCb).astype(np.float32)
        probe = np.zeros((rh, rw), np.uint8)
        for e in self.eyes:
            cheek = e - up * 0.75 * d
            _ellipse(probe, cheek, (0.18 * d, 0.14 * d), self.angle, 255)
        sel = (probe > 0) & (geo > 0.5)
        if sel.sum() < 20:
            sel = geo > 0.5
        cr, cb = ycc[..., 1][sel], ycc[..., 2][sel]
        self.cheek_y = float(np.median(ycc[..., 0][sel])) if sel.any() else 128.0
        mcr, mcb = (float(np.median(cr)), float(np.median(cb))) if sel.any() else (150.0, 110.0)
        scr = max(3.0, float(np.std(cr)) * 2.0) if sel.any() else 8.0
        scb = max(3.0, float(np.std(cb)) * 2.0) if sel.any() else 8.0
        dist2 = ((ycc[..., 1] - mcr) / scr) ** 2 + ((ycc[..., 2] - mcb) / scb) ** 2
        tone = np.exp(-0.5 * np.maximum(0.0, dist2 - 1.0)).astype(np.float32)
        self.cheek_crcb = (mcr, mcb)

        # Sicher keine Haut: farblos oder deutlich dunkler als die Wange (Brillengestell, Bartstoppeln, Haar, Schatten
        # im Mundwinkel). Mit Abstand aussparen, damit Glätten und Aufhellen nicht an deren Kanten ziehen.
        not_skin = (dist2 > 9.0) | (ycc[..., 0] < 0.55 * self.cheek_y)
        if not_skin.any():
            g = max(1, int(round(0.025 * d)))
            not_skin = cv2.dilate(not_skin.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * g + 1, 2 * g + 1)))
            tone = tone * (1.0 - cv2.GaussianBlur(not_skin.astype(np.float32), (0, 0), 0.01 * d + 0.5))
        feather = 0.03 * d
        self.skin = cv2.GaussianBlur(geo * tone, (0, 0), feather)
        self.geo = geo


# ---------------------------------------------------------------- Werkzeuge
#
# Masken, Fleckensuche und alle großen Weichzeichner laufen auf einer verkleinerten Fassung des Gesichts
# (Augenabstand höchstens WORK_D): das Ergebnis ist dort ohnehin glatt. In voller Auflösung bleiben nur die
# feine Hautstruktur und das Zusammenführen. So kostet ein bildfüllendes Gesicht kaum mehr als ein kleines.

WORK_D = 160.0
SMOOTH_R = 0.07              # Radius des Tiefpasses (Anteil Augenabstand)
SMOOTH_EPS = (0.002, 0.04)   # Toleranz bei 0 und Zuwachs bis 100
EYE_ZONE = (0.32, 0.38, 0.17)  # Abstand unter dem Auge, halbe Breite, halbe Höhe (Anteil Augenabstand)
EYE_LIFT = 1.4
EYE_SMOOTH = (0.05, 0.75)    # Augenringe: Toleranz und Anteil der Glättung in der Zone bei 100


class _Work:
    """Ausschnitt eines Gesichts: volle Auflösung (x, Werte 0–1) und verkleinerte Fassung mit Maske."""

    def __init__(self, img: np.ndarray, face: dict):
        probe = _Face(img, face, masks=False)
        self.roi = probe.roi
        y0, y1, x0, x1 = self.roi
        self.full = np.ascontiguousarray(img[y0:y1, x0:x1])
        self.h, self.w = self.full.shape[:2]
        self.scale = min(1.0, WORK_D / face["d"])
        if self.scale < 1.0:
            sw, sh = max(8, round(self.w * self.scale)), max(8, round(self.h * self.scale))
            small = cv2.resize(self.full, (sw, sh), interpolation=cv2.INTER_AREA)
            sx, sy = sw / self.w, sh / self.h
            o = np.array([x0, y0], np.float32)
            k = np.array([sx, sy], np.float32)
            moved = {"d": face["d"] * (sx + sy) / 2, "eyes": tuple((e - o) * k for e in face["eyes"]),
                     "nose": (face["nose"] - o) * k, "mouth": tuple((m - o) * k for m in face["mouth"])}
            self.small = small
            self.f = _Face(small, moved, whole=True)
        else:
            self.small = self.full
            self.f = probe
            self.f.build(img)

    def up(self, a: np.ndarray) -> np.ndarray:
        """Feld der kleinen Fassung auf volle Auflösung (weich)."""
        if a.shape[0] == self.h and a.shape[1] == self.w:
            return a
        return cv2.resize(a, (self.w, self.h), interpolation=cv2.INTER_LINEAR)


def _box(a: np.ndarray, r: int) -> np.ndarray:
    return cv2.boxFilter(a, -1, (2 * r + 1, 2 * r + 1), borderType=cv2.BORDER_REFLECT)


def _smooth(x: np.ndarray, wk: _Work, amount: float, mask: np.ndarray | None = None, eps: float | None = None) -> np.ndarray:
    """Haut glätten: Frequenztrennung. Mittlere Frequenzen (Flecken, Unebenheiten) stark dämpfen,
    feine Struktur (Poren) mäßig, große Formen (Licht, Schatten) bleiben.
    Tiefpass kantentreu (geführter Filter je Kanal); seine Koeffizienten entstehen klein und gelten groß.
    mask (klein, 0–1): wo geglättet wird, sonst die Hautmaske."""
    f = wk.f
    small = wk.small.astype(np.float32) / 255.0
    a = amount / 100.0
    r = max(2, int(round(SMOOTH_R * f.d)))
    # Toleranz des Filters: klein hält Fältchen und Poren als Kanten fest, groß glättet sie mit
    if eps is None:
        eps = SMOOTH_EPS[0] + SMOOTH_EPS[1] * a
    mean = _box(small, r)
    var = np.maximum(_box(small * small, r) - mean * mean, 0.0)
    A = var / (var + eps)
    B = mean - A * mean
    A, B = wk.up(_box(A, r)), wk.up(_box(B, r))
    low = A * x + B
    fine_s = max(0.6, 0.012 * f.d / wk.scale)
    blur_fine = cv2.GaussianBlur(x, (0, 0), fine_s)
    fine = x - blur_fine
    mid = blur_fine - low
    k_mid = 1.0 - 0.85 * a
    k_fine = 1.0 - 0.4 * a    # Poren bleiben auch bei 100 zu gut der Hälfte
    y = low + k_mid * mid + k_fine * fine
    return x + (y - x) * wk.up(f.skin if mask is None else mask)[..., None]


def _blemish(x: np.ndarray, wk: _Work, amount: float) -> np.ndarray:
    """Kleine Flecken: deutlich dunkler oder röter als die Umgebung, rundlich, klein → ausfüllen.
    Suchen und Ausfüllen in der kleinen Fassung, die feine Hautstruktur kommt aus der vollen."""
    f = wk.f
    crop = wk.small
    d = f.d
    a = amount / 100.0
    ycc = cv2.cvtColor(crop, cv2.COLOR_RGB2YCrCb)
    k = min(255, _odd(0.14 * d))
    Y, Cr = np.ascontiguousarray(ycc[..., 0]), np.ascontiguousarray(ycc[..., 1])
    bgY = cv2.medianBlur(Y, k).astype(np.float32)
    bgCr = cv2.medianBlur(Cr, k).astype(np.float32)
    # Bildrauschen nicht als Fleck zählen: leicht weichgezeichnet vergleichen
    ns = max(0.8, 0.008 * d)
    dark = bgY - cv2.GaussianBlur(Y.astype(np.float32), (0, 0), ns)
    red = cv2.GaussianBlur(Cr.astype(np.float32), (0, 0), ns) - bgCr
    core = cv2.erode((f.geo > 0.6).astype(np.uint8), np.ones((3, 3), np.uint8))
    sel = core > 0
    if not sel.any():
        return x

    def spread(v):  # robuste Streuung auf der Haut (MAD)
        v = v[sel]
        return 1.4826 * float(np.median(np.abs(v - np.median(v))))

    thr_dark = max(14.0 - 8.0 * a, (4.5 - 1.5 * a) * spread(dark))   # 14 … 6 Helligkeitsstufen
    thr_red = max(9.0 - 5.0 * a, (4.5 - 1.5 * a) * spread(red))
    cand = (((dark > thr_dark) | (red > thr_red)) & sel).astype(np.uint8)
    n, lab, stats, _ = cv2.connectedComponentsWithStats(cand, 8)
    min_area = max(2, int((0.012 * d) ** 2))
    max_area = int((0.09 * d) ** 2 * 3.14)
    w, h, area = stats[:, 2], stats[:, 3], stats[:, 4]
    ok = (area >= min_area) & (area <= max_area) & (np.maximum(w, h) <= 3.0 * np.maximum(1, np.minimum(w, h)))  # länglich: Falte, Haar, Wimper
    ok[0] = False
    keep = np.where(ok[lab], 255, 0).astype(np.uint8)
    if not keep.any():
        return x
    grow = max(1, int(round(0.012 * d)))
    keep = cv2.dilate(keep, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * grow + 1, 2 * grow + 1)))
    filled = cv2.inpaint(crop, keep, max(2.0, 0.03 * d), cv2.INPAINT_TELEA)
    soft = cv2.GaussianBlur(keep.astype(np.float32) / 255.0, (0, 0), max(0.8, 0.008 * d))
    # Füllung ist glatt: groß nur ihr Tiefpass, dazu die feine Hautstruktur der vollen Fassung (halb)
    fill = wk.up(filled.astype(np.float32) / 255.0)
    s_fine = max(0.6, 0.01 * d / wk.scale)
    fine = x - cv2.GaussianBlur(x, (0, 0), s_fine)
    y = fill + 0.5 * fine
    return x + (y - x) * wk.up(soft)[..., None]


def _undereye(x: np.ndarray, wk: _Work, amount: float) -> np.ndarray:
    """Bereich unter den Augen an die Wange angleichen: aufhellen und Blau/Violett zurücknehmen.
    Nur die groben Anteile ändern sich (Korrektur klein gerechnet, glatt hochskaliert), die Hautstruktur bleibt."""
    f = wk.f
    d = f.d
    a = amount / 100.0
    rh, rw = wk.small.shape[:2]
    zone = np.zeros((rh, rw), np.float32)
    eyes = np.zeros((rh, rw), np.float32)
    for e in f.eyes:
        _ellipse(zone, e - f.up * EYE_ZONE[0] * d, (EYE_ZONE[1] * d, EYE_ZONE[2] * d), f.angle, 1.0)
        _ellipse(eyes, e, (0.27 * d, 0.12 * d), f.angle, 1.0)
    zone = np.clip(zone - eyes, 0.0, 1.0)
    zone = cv2.GaussianBlur(zone, (0, 0), 0.07 * d) * np.clip(f.skin * 1.5, 0.0, 1.0)  # nur Haut, nie Gestell oder Wimpern
    zone = zone * np.clip(1.0 - cv2.GaussianBlur(eyes, (0, 0), 0.03 * d) * 1.5, 0.0, 1.0)
    if zone.max() <= 0.01:
        return x
    ycc = cv2.cvtColor(wk.small, cv2.COLOR_RGB2YCrCb).astype(np.float32)
    s = max(1.0, 0.05 * d)
    lowY = cv2.GaussianBlur(ycc[..., 0], (0, 0), s)
    lowCr = cv2.GaussianBlur(ycc[..., 1], (0, 0), s)
    lowCb = cv2.GaussianBlur(ycc[..., 2], (0, 0), s)
    mcr, mcb = f.cheek_crcb
    delta = np.dstack([zone * a * np.clip(f.cheek_y - lowY, 0.0, 80.0) * EYE_LIFT,
                       zone * a * (mcr - lowCr) * 0.7,
                       zone * a * (mcb - lowCb) * 0.7]).astype(np.float32)
    # YCrCb → RGB ist linear: die Änderung lässt sich direkt umrechnen (Werte 0–255 → 0–1)
    m = np.array([[1.0, 1.403, 0.0], [1.0, -0.714, -0.344], [1.0, 0.0, 1.773]], np.float32)
    drgb = delta @ m.T / 255.0
    x = x + wk.up(drgb)
    # Fältchen und Schatten der Zone mit glätten, kräftiger als die übrige Haut
    return _smooth(x, wk, 100.0 * a * EYE_SMOOTH[1], mask=zone * np.clip(f.skin * 1.5, 0.0, 1.0), eps=EYE_SMOOTH[0])


# [feature:photoprocess]
def _follow(base16: np.ndarray, before: np.ndarray, after: np.ndarray, matrix: "np.ndarray | None" = None) -> None:
    """Szenendaten im selben Verhältnis ändern wie das Bild (beide sRGB-kodiert); unveränderte Pixel bleiben.
    matrix: base16 liegt in den Farben des Sensors (tonemap.Scene); das Verhältnis gilt in sRGB."""
    changed = (before != after).any(axis=2)
    ratio = (after[changed].astype(np.float32) + 1.0) / (before[changed].astype(np.float32) + 1.0)
    if matrix is None:
        base16[changed] = np.clip(base16[changed] * ratio + 0.5, 0, 65535).astype(np.uint16)
        return
    from . import tonemap as tm
    lin = np.maximum(tm._lut16_lin()[base16[changed]] @ matrix.T, 0.0)
    lin = np.maximum(tm._dec_wide(tm._enc_wide(lin) * ratio) @ np.linalg.inv(matrix).T.astype(np.float32), 0.0)
    base16[changed] = (tm._enc_lut(np.minimum(lin, 1.0)) * np.float32(65535.0) + np.float32(0.5)).astype(np.uint16)


def apply(img: np.ndarray, settings: dict | None, faces: list[dict] | None = None, scene=None) -> int:
    """Wendet die Retusche auf img (aufrecht, RGB uint8) in place an. Gibt die Zahl der Gesichter zurück.
    scene: Szenendaten dazu (Fassung 2 mit RAW), sie werden mitgeführt."""
# [feature:photoprocess:else]
# def apply(img: np.ndarray, settings: dict | None, faces: list[dict] | None = None) -> int:
#     """Wendet die Retusche auf img (aufrecht, RGB uint8) in place an. Gibt die Zahl der Gesichter zurück."""
# [/feature:photoprocess]
    s = sanitize(settings)
    if not s:
        return 0
    if faces is None:
        faces = find_faces(img)
    for face in faces:
        wk = _Work(img, face)
        x = wk.full.astype(np.float32) / 255.0
        # Reihenfolge wie beim Retuschieren von Hand: erst Flecken, dann Augenringe, zuletzt glätten
        if s.get("blemish"):
            x = _blemish(x, wk, s["blemish"])
        if s.get("undereye"):
            x = _undereye(x, wk, s["undereye"])
        if s.get("smooth"):
            x = _smooth(x, wk, s["smooth"])
        y0, y1, x0, x1 = wk.roi
        done = np.clip(x * 255.0 + 0.5, 0, 255).astype(np.uint8)
        # [feature:photoprocess]
        if scene is not None:
            _follow(scene.base16[y0:y1, x0:x1], img[y0:y1, x0:x1], done, scene.matrix)
        # [/feature:photoprocess]
        img[y0:y1, x0:x1] = done
    return len(faces)
