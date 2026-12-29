"""Referenz-Implementierung: wendet das Korrektur-JSON auf ein Bild an.

Wird von der Engine intern genutzt, um ihre eigenen Vorschläge an der
Vorschau zu überprüfen (Simulation), und von /develop für Vorschau und
Vollauflösung. Eingabe/Ausgabe: RGB uint8.

Speicher: Großflächige Ebenen (kantenerhaltende Basis, Dunst) werden auf
einer Fassung mit höchstens GUIDE_EDGE Pixeln langer Kante berechnet und
bilinear hochgerechnet („Fast Guided Filter“). Alles Punktweise läuft in
Streifen. Bis GUIDE_EDGE ist das Ergebnis exakt, darüber praktisch gleich.
"""

from __future__ import annotations

# [feature:photoprocess]
# Zwei Stufen. Zuerst das Licht: Weißabgleich, Belichtung, Tiefen, Lichter und
# Klarheit wirken auf lineares Licht (tonemap.py) - bei einem RAW auf die Daten
# vor der Wiedergabekurve der Kamera, sonst auf das zurückgerechnete sRGB-Bild.
# Danach die Wiedergabe: Schwarz, Weiß, Kontrast, Dunst und Farbe.
import math

import cv2
import numpy as np

from . import dehaze as dz
from . import tonemap as tm

GUIDE_EDGE = 1600   # Auflösung der großflächigen Ebenen
STRIP = 256         # Zeilen pro Streifen
GUIDE_EPS = 0.01


# ---------------------------------------------------------------- Hilfen

def _srgb_to_lin_exact(x):
    return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)


def _lin_to_srgb_exact(x):
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(x, 1 / 2.4) - 0.055)


# Lookup-Tabellen statt pow() auf Millionen Pixeln
_LUT_U8_TO_LIN = _srgb_to_lin_exact(np.arange(256) / 255.0).astype(np.float32)
_LUT_N = 65536
_LUT_LIN_TO_SRGB = _lin_to_srgb_exact(np.linspace(0, 1, _LUT_N)).astype(np.float32)
_LUMA = np.array([[0.2126, 0.7152, 0.0722]], np.float32)


def srgb_u8_to_lin(img: np.ndarray) -> np.ndarray:
    return _LUT_U8_TO_LIN[img]


def lin_to_srgb(x: np.ndarray) -> np.ndarray:
    i = np.clip(x, 0.0, 1.0)
    i = (i * (_LUT_N - 1) + 0.5).astype(np.uint16)
    return _LUT_LIN_TO_SRGB[i]


def luma(rgb: np.ndarray) -> np.ndarray:
    return cv2.transform(rgb, _LUMA)


def smoothstep(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - np.float32(e0)) * np.float32(1.0 / (e1 - e0)), 0.0, 1.0)
    return t * t * (np.float32(3) - np.float32(2) * t)


def subject_mask(h: int, w: int, region: dict, y0: int = 0, y1: int | None = None) -> np.ndarray:
    """Weiche Ellipse im Motivrahmen (Werte 0…1), optional nur Zeilen y0…y1."""
    y1 = h if y1 is None else y1
    cx = (region["x"] + region["w"] / 2) * w
    cy = (region["y"] + region["h"] / 2) * h
    rx = max(2.0, region["w"] * w / 2 * 1.15)
    ry = max(2.0, region["h"] * h / 2 * 1.15)
    yy = np.arange(y0, y1, dtype=np.float32)[:, None]
    xx = np.arange(w, dtype=np.float32)[None, :]
    d = np.sqrt(((xx - cx) / rx) ** 2 + ((yy - cy) / ry) ** 2)
    return (1.0 - smoothstep(0.6, 1.25, d)).astype(np.float32)


def shoulder(x: np.ndarray, knee: float = 0.8) -> np.ndarray:
    """Weiches Abrollen der Lichter oberhalb des Knies statt hartem Clipping."""
    over = x > knee
    y = x.copy()
    r = 1.0 - knee
    y[over] = knee + r * (1.0 - np.exp(-(x[over] - knee) / r))
    return y


def contrast_curve(x: np.ndarray, amount: float, pivot: float = 0.45) -> np.ndarray:
    """Monotone S-Kurve, amount -1…1."""
    a = amount * 0.8
    lo = x < pivot
    t = np.where(lo, x / pivot, (x - pivot) / (1 - pivot))
    # untere Hälfte: Kurve unter der Diagonale, obere darüber (bei a>0)
    s_lo = t - a * t * (1 - t) * 0.5
    s_hi = t + a * t * (1 - t) * 0.5
    return np.where(lo, s_lo * pivot, pivot + s_hi * (1 - pivot)).astype(np.float32)


def straighten(img: np.ndarray, deg: float) -> np.ndarray:
    """Dreht um deg (positiv = gegen den Uhrzeigersinn) und schneidet randlos zu."""
    if abs(deg) < 0.05:
        return img
    h, w = img.shape[:2]
    th = math.radians(abs(deg))
    c, s = math.cos(th), math.sin(th)
    scale = min(w / (w * c + h * s), h / (w * s + h * c))
    M = cv2.getRotationMatrix2D((w / 2, h / 2), deg, 1.0 / scale)
    return cv2.warpAffine(img, M, (w, h), flags=cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_REFLECT)


def guided_coeffs(L: np.ndarray, radius: float, eps: float = GUIDE_EPS) -> tuple[np.ndarray, np.ndarray]:
    """Selbstgeführter Guided Filter (He et al.): Basis = A·L + B."""
    r = max(2, int(round(radius)))
    k = (2 * r + 1, 2 * r + 1)
    mean = cv2.boxFilter(L, -1, k, borderType=cv2.BORDER_REFLECT)
    var = cv2.boxFilter(L * L, -1, k, borderType=cv2.BORDER_REFLECT) - mean * mean
    a = var / (var + np.float32(eps))
    b = mean - a * mean
    A = cv2.boxFilter(a, -1, k, borderType=cv2.BORDER_REFLECT)
    B = cv2.boxFilter(b, -1, k, borderType=cv2.BORDER_REFLECT)
    return A, B


def _upsample_rows(small: np.ndarray, w: int, h: int, y0: int, y1: int) -> np.ndarray:
    """Bilinear hochgerechnete Zeilen y0…y1 einer kleinen Ebene (wie cv2.resize, ohne Vollbild)."""
    hs, ws = small.shape[:2]
    if hs == h and ws == w:
        return small[y0:y1]
    mx = ((np.arange(w, dtype=np.float32) + 0.5) * (ws / w) - 0.5)[None, :]
    my = ((np.arange(y0, y1, dtype=np.float32) + 0.5) * (hs / h) - 0.5)[:, None]
    map_x = np.broadcast_to(mx, (y1 - y0, w)).astype(np.float32)
    map_y = np.broadcast_to(my, (y1 - y0, w)).astype(np.float32)
    return cv2.remap(small, map_x, map_y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


# ---------------------------------------------------------------- Bausteine

class _Plan:
    """Vorberechnete Parameter einer Korrektur."""

    def __init__(self, corr: dict, img: np.ndarray, scene: "tm.Scene | None" = None):
        g = self.g = corr["global"]
        sa = corr.get("subject_adjustments") or {}
        self.h, self.w = img.shape[:2]
        self.long_edge = max(self.h, self.w)
        self.region = sa["region"] if sa.get("apply") else None
        self.sub_ev = float(sa.get("exposure_ev") or 0) if self.region else 0.0
        self.sub_sh = float(sa.get("shadows") or 0) / 100.0 if self.region else 0.0

        t, m = g["temperature_shift"] / 50.0, g["tint_shift"] / 50.0
        self.gains = None
        if t or m:
            # ±50 entspricht etwa ±13 b* bzw. ±11 a* auf Mittelgrau; Grau behält seine Helligkeit
            gains = np.array([2 ** (0.5 * t), 2 ** (-0.45 * m), 2 ** (-0.5 * t)], np.float32)
            self.gains = gains / float(_LUMA[0] @ gains)
        self.linear = bool(self.gains is not None or self.sub_ev)
        self.ev_lut = _exposure_lut(g["exposure_ev"]) if g["exposure_ev"] else None
        self.exposure = _Exposure(g["exposure_ev"], self.ev_lut) if g["exposure_ev"] else None

        # Schulter nur, wenn irgendein Pixel über Weiß geschoben wird (global entschieden)
        self.shoulder = False
        if self.linear:
            peak = _LUT_U8_TO_LIN[img.reshape(-1, 3).max(axis=0)]
            if self.gains is not None:
                peak = peak * self.gains
            self.shoulder = float(peak.max()) * 2.0 ** max(self.sub_ev, 0.0) > 1.0

        self.bp = -0.06 * g["blacks"] / 100.0
        self.wp = 1.0 - 0.06 * g["whites"] / 100.0
        self.dehaze = g["dehaze"] / 100.0
        self.sat = g["saturation"] / 100.0
        self.vib = g["vibrance"] / 100.0
        # Kräftig zurückgenommene Lichter bei angehobener Belichtung: helle Stellen gar nicht erst über Weiß
        # schieben (siehe _light); der Rest der Lichter-Regel wirkt dafür schwächer.
        hl = g["highlights"] / 100.0
        self.hl_hold = float(smoothstep(0.3, 0.75, np.float32(-hl))) if g["exposure_ev"] > 0 else 0.0
        self.hl_tone = hl * (1.0 - 0.7 * self.hl_hold)

        # Licht: Tiefen, Lichter und Klarheit als lokale Tonwertanpassung
        self.tone_sh = g["shadows"] / 100.0
        self.clarity = g["clarity"] / 100.0
        self.local = bool(self.tone_sh or hl or self.clarity or self.sub_sh)
        # Szenendaten nur, wenn am Licht etwas geändert wird - sonst ist das Grundbild schon das Ergebnis
        self.scene = scene if scene is not None and (self.local or self.linear or g["exposure_ev"] or self.dehaze) else None
        self.tone_hl = hl if self.scene is not None else self.hl_tone
        self.anchor, self.white = float(np.log2(tm.MID_GREY)), 0.0
        self.scene_shoulder = False
        if self.scene is not None:
            # Die Belichtung kommt nach der Wiedergabekurve (Kurve wie Lightroom, siehe _exposure_lut). Tiefen und Lichter
            # sollen aber das belichtete Bild meinen: ihr Bezug wandert um die Belichtung mit.
            self.anchor, self.white = scene.anchor - g["exposure_ev"], scene.white - g["exposure_ev"]
            peak = tm._lut16_lin()[scene.base16.reshape(-1, 3).max(axis=0)]
            if self.gains is not None:
                peak = peak * self.gains
            self.scene_shoulder = float(peak.max()) * 2.0 ** max(self.sub_ev, 0.0) > 1.0
        # Hautschutz nur, wenn etwas aufgehellt wird (Belichtung, Tiefen, Motiv)
        self.skin_guard = bool(g["exposure_ev"] > 0 or g["shadows"] > 0 or self.sub_ev > 0 or self.sub_sh > 0)


# Belichtung wie Lightroom (gemessen 31.10.2026 an einem JPG, nur Belichtung −2 in LR Classic): LR fährt eine Kurve, die auf
# R, G und B gleich wirkt - nicht ×2^EV im Linearlicht. Nachgebildet als Verschiebung vor einer Filmkurve
# F(s) = sRGB((tanh(k·s)/tanh(k))^g): das Bild gilt als F(Szene), neu ist F(Szene·2^EV). Abdunkeln drückt so die Mitten
# stärker als die Lichter, die Farben bleiben kräftig; Aufhellen läuft weich in die Schulter. Abweichung zu LR < 2/255.
_EV_K, _EV_G = 3.776, 1.33
_EV_GRID = np.linspace(0.0, 1.0, 4097, dtype=np.float64)


def _film(s: np.ndarray) -> np.ndarray:
    t = np.clip(np.tanh(_EV_K * s) / np.tanh(_EV_K), 0.0, 1.0) ** _EV_G
    return np.where(t <= 0.0031308, t * 12.92, 1.055 * np.power(t, 1 / 2.4) - 0.055)


_EV_FILM = _film(_EV_GRID)


def _exposure_lut(ev: float) -> np.ndarray:
    """Kurve 0…1 → 0…1 (4097 Stützstellen) für eine Belichtung in Blendenstufen."""
    scene = np.interp(_EV_GRID, _EV_FILM, _EV_GRID)
    return _film(scene * 2.0 ** ev).astype(np.float32)


class _Exposure:
    """Die Belichtungskurve für die Wiedergabe der Szenendaten (tonemap.Scene.display)."""

    def __init__(self, ev: float, lut: np.ndarray):
        self.ev, self.lut = float(ev), lut

    def channels(self, out: np.ndarray) -> np.ndarray:
        """Die Kurve je Farbkanal auf sRGB-Werte (float 0…1)."""
        return self.lut[(np.clip(out * np.float32(4096.0), 0.0, 4096.0) + 0.5).astype(np.int32)]

    @staticmethod
    def scene_of(shown: np.ndarray) -> np.ndarray:
        """Belichtungswert der Filmkurve (0…1, 1 = Weiß), der eine Helligkeit des fertigen Bildes ergibt."""
        return np.interp(shown, _EV_FILM, _EV_GRID).astype(np.float32)

    def shown(self, scene: np.ndarray) -> np.ndarray:
        """Helligkeit im fertigen Bild für einen Belichtungswert, nach der Belichtung."""
        return np.interp(np.clip(scene * 2.0 ** self.ev, 0.0, 1.0), _EV_GRID, _EV_FILM).astype(np.float32)


def _light(p: _Plan, img: np.ndarray, mask: np.ndarray | None) -> np.ndarray:
    """Weißabgleich (linear) + Belichtung (Kurve wie Lightroom) → sRGB float 0…1."""
    if not p.linear:
        out = img.astype(np.float32) * np.float32(1 / 255.0)
    else:
        lin = srgb_u8_to_lin(img)
        if p.gains is not None:
            lin = lin * p.gains
        if mask is not None and p.sub_ev:
            # nur Dunkles im Motivbereich anheben – heller Hintergrund (Himmel) bekommt keinen Lichthof
            dark = 1.0 - smoothstep(0.35, 0.7, luma(img.astype(np.float32) * np.float32(1 / 255.0)))
            lin = lin * np.exp2(mask * dark * np.float32(p.sub_ev))[..., None]
        if p.shoulder:
            mx = lin.max(axis=2)
            lin *= (shoulder(mx) / np.maximum(mx, 1e-6))[..., None]
        out = lin_to_srgb(lin)
    return _expose(p, out, p.hl_hold)


def _expose(p: _Plan, out: np.ndarray, hl_hold: float = 0.0) -> np.ndarray:
    """Belichtung als Kurve auf sRGB-Werten (float 0…1), je Kanal gleich."""
    if p.ev_lut is None:
        return out
    idx = np.clip(out * np.float32(4096.0), 0.0, 4096.0)
    lit = p.ev_lut[(idx + 0.5).astype(np.int32)]
    if hl_hold:
        # je heller die Stelle im Original, desto weniger Anhebung: Zeichnung und Farbe im Fenster bleiben
        hold = np.float32(0.78 * hl_hold) * smoothstep(0.3, 1.0, luma(out))[..., None]
        lit = lit + (out - lit) * hold
    return lit


def _light_scene(p: _Plan, lin: np.ndarray, mask: np.ndarray | None) -> np.ndarray:
    """Weißabgleich und Motivaufhellung auf den Szenendaten eines RAW (lineares Licht, 1,0 = Sättigung des Sensors)."""
    if p.gains is not None:
        lin = lin * p.gains
    if mask is not None and p.sub_ev:
        # nur Dunkles im Motivbereich anheben – heller Hintergrund (Himmel) bekommt keinen Lichthof
        dark = 1.0 - smoothstep(-1.0, 1.5, tm.log_luma(lin) - np.float32(p.anchor))
        lin = lin * np.exp2(mask * dark * np.float32(p.sub_ev))[..., None]
    if p.scene_shoulder:
        # In den Farben des Sensors gespeichert reichen kräftige Farben von sich aus über 1: Dort zählt die Helligkeit
        mx = lin.max(axis=2) if p.scene.matrix is None else np.maximum(luma(lin), 0.0)
        lin = lin * (shoulder(mx) / np.maximum(mx, 1e-6))[..., None]
    return lin


class _Local:
    """Lokale Tonwertanpassung eines Bildes: Verstärkung in Blendenstufen je Pixel (Tiefen, Lichter, Klarheit)."""

    def __init__(self, p: _Plan, lin_small: np.ndarray):
        self.main = tm.LocalTone(lin_small, p.tone_sh, p.tone_hl, p.clarity, p.anchor, p.white)
        # Motivbereich mit eigener Tiefen-Anhebung: zweite Karte, über die Maske eingeblendet
        self.sub = (tm.LocalTone(lin_small, float(np.clip(p.tone_sh + p.sub_sh, -1.0, 1.0)), p.tone_hl, p.clarity, p.anchor, p.white)
                    if p.sub_sh else None)

    def gain(self, lin: np.ndarray, w: int, h: int, y0: int, y1: int, mask: np.ndarray | None) -> np.ndarray | None:
        if not self.main.active and (self.sub is None or mask is None or not self.sub.active):
            return None
        l = tm.log_luma(lin)
        g = self.main.gain_rows(l, w, h, y0, y1) if self.main.active else np.zeros_like(l)
        if self.sub is not None and mask is not None and self.sub.active:
            g = g + mask * (self.sub.gain_rows(l, w, h, y0, y1) - g)
        return g


def _lit(p: _Plan, local: "_Local | None", img: np.ndarray, y0: int, y1: int, mask: np.ndarray | None,
         haze: "dz.Haze | None" = None) -> np.ndarray:
    """Stufe Licht für die Zeilen y0…y1 von img (ganzes Bild oder kleine Fassung) → sRGB float 0…1."""
    scene = p.scene if p.scene is None or p.scene.shape == img.shape[:2] else p.scene_small
    if local is None and scene is None and haze is None:
        return _light(p, img[y0:y1], mask)
    h, w = img.shape[:2]
    lin = _light_scene(p, scene.lin_rows(y0, y1), mask) if scene is not None else tm.lin_from_srgb(_light(p, img[y0:y1], mask))
    if haze is not None:
        lin = haze.apply_rows(lin, w, h, y0, y1)
    gain = local.gain(lin, w, h, y0, y1, mask) if local is not None else None
    if gain is not None:
        lin = tm.apply_gain(lin, gain)
    return scene.display(lin, y0, y1, img[y0:y1], p.exposure) if scene is not None else tm._enc_lut(tm.to_gamut(lin))


def _tone(p: _Plan, L: np.ndarray, base: np.ndarray) -> np.ndarray:
    """Schwarz, Weiß und Kontrast auf der Basisebene, das Feine bleibt → Luminanz vor Dunst."""
    detail = L - base
    b = (base - np.float32(p.bp)) * np.float32(1.0 / max(p.wp - p.bp, 1e-3))
    b = np.clip(b, 0.0, 1.0)
    if p.g["contrast"]:
        b = contrast_curve(b, p.g["contrast"] / 100.0)
    return b + detail


SKIN_LIFT = (1.3, 2.2)   # Aufhellung (Faktor auf die Luminanz), ab der der Hautschutz greift … voll wirkt
SKIN_C_PER_L = 0.7       # höchste Buntheit aufgehellter Haut: C ≤ 0,7·L + 6


def _color(p: _Plan, rgb: np.ndarray, lift: np.ndarray | None = None) -> np.ndarray:
    """Sättigung / Dynamik in Lab, Hauttöne geschützt.

    lift: Aufhellungsfaktor je Pixel (Luminanz nachher/vorher). Kamera-JPGs geben tiefe Schatten
    deutlich zu bunt wieder (Tonkurve je Kanal). Werden sie stark aufgehellt, bleibt dieses
    Verhältnis erhalten – Haut wird rot. Daher wird die Buntheit stark aufgehellter Hauttöne
    auf ein natürliches Maß im Verhältnis zur Helligkeit begrenzt.
    """
    guard = lift is not None and p.skin_guard and float(lift.max()) > SKIN_LIFT[0]
    if not (p.sat or p.vib or guard):
        return rgb
    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2Lab)
    A, B = lab[..., 1], lab[..., 2]
    C = np.sqrt(A * A + B * B)
    hue = np.degrees(np.arctan2(B, A))
    skin = smoothstep(10, 25, hue) * (1 - smoothstep(60, 75, hue)) * (1 - smoothstep(35, 55, C))
    f = 1.0 + p.sat + p.vib * (1.0 - np.clip(C / 60.0, 0, 1)) * (1.0 - 0.6 * skin)
    if guard:
        # Hautfarbton ohne Buntheitsgrenze: gerade die übersättigte Haut soll erfasst werden
        w = smoothstep(12, 25, hue) * (1 - smoothstep(58, 70, hue)) * smoothstep(SKIN_LIFT[0], SKIN_LIFT[1], lift)
        c_max = np.float32(SKIN_C_PER_L) * lab[..., 0] + np.float32(6.0)
        cf = C * f
        # weit bunter als jede Haut (rotes Kleidungsstück): Grenze weich verdoppeln, der Gegenstand bleibt kräftig
        c_max = c_max * (1.0 + smoothstep(1.8, 2.4, cf / c_max))
        capped = np.minimum(cf, c_max)
        f = f * (1.0 - w) + (capped / np.maximum(cf, 1e-4)) * f * w
    lab[..., 1] = A * f
    lab[..., 2] = B * f
    return np.clip(cv2.cvtColor(lab, cv2.COLOR_Lab2RGB), 0.0, 1.0)


def _sharpen_inplace(out: np.ndarray, amount: float, long_edge: int) -> None:
    """Unscharfmaske nur auf Luminanz, streifenweise mit Überlappung."""
    h = out.shape[0]
    radius = max(0.6, long_edge / 5000.0)
    halo = int(math.ceil(radius * 4)) + 2
    prev = None  # ungeschärfte Zeilen direkt über dem aktuellen Streifen (statt Vollbildkopie)
    for y0 in range(0, h, STRIP):
        y1 = min(h, y0 + STRIP)
        a1 = min(h, y1 + halo)
        block = out[y0:a1] if prev is None else np.concatenate([prev, out[y0:a1]])
        top = 0 if prev is None else prev.shape[0]
        rgb = block.astype(np.float32) * np.float32(1 / 255.0)
        L = luma(rgb)
        hp = L - cv2.GaussianBlur(L, (0, 0), radius, borderType=cv2.BORDER_REFLECT)
        hp *= smoothstep(0.004, 0.02, np.abs(hp))
        res = np.clip(rgb + (np.float32(amount) * hp)[..., None], 0.0, 1.0)
        prev = out[max(y0, y1 - halo):y1].copy()
        out[y0:y1] = (res[top:top + (y1 - y0)] * 255.0 + 0.5).astype(np.uint8)


# ---------------------------------------------------------------- Pipeline

def _uses_scene(corr: dict) -> bool:
    """Greift etwas auf die Szenendaten zu? Dieselbe Frage wie in _Plan, vor dem Aufwand für Entzerren und Kopieren."""
    g, sa = corr["global"], corr.get("subject_adjustments") or {}
    keys = ("exposure_ev", "highlights", "shadows", "clarity", "dehaze", "temperature_shift", "tint_shift")
    return any(g[k] for k in keys) or bool(sa.get("apply") and (sa.get("exposure_ev") or sa.get("shadows")))


def process_of(corr: dict) -> int:
    """Fassung der Entwicklung, für die die Werte in corr gedacht sind (1, wenn nichts dabei steht)."""
    try:
        return 2 if int(corr.get("process") or 1) >= 2 else 1
    except (TypeError, ValueError, OverflowError):
        return 1


def apply_corrections(img_rgb: np.ndarray, corr: dict, *, simulate: bool = False,
                      inplace: bool = False, scene: "tm.Scene | None" = None) -> np.ndarray:
    """Wendet die Korrekturen an. simulate=True überspringt Schärfen/Drehen (nur Tonwerte).
    inplace=True schreibt das Ergebnis in img_rgb (spart bei großen Bildern ein Vollbild).
    scene: Szenendaten zu img_rgb (RAW, gleiche Größe) - dann greifen Belichtung, Tiefen und Lichter auf sie zu.
    Ohne "process": 2 in corr rechnet die Fassung 1 (develop_v1): schon bearbeitete Fotos behalten ihr Aussehen."""
    if process_of(corr) < 2:
        from . import develop_v1
        return develop_v1.apply_corrections(img_rgb, corr, simulate=simulate, inplace=inplace)
    # [feature:lenscorr]
    if scene is not None and corr.get("lens") and not simulate:
        from . import lens
        if lens.active(corr["lens"]):
            # Beim RAW gehört die Objektivkorrektur vor die Wiedergabekurve: Aufgehellte Ecken laufen dann in dieselbe weiche
            # Schulter wie jede helle Stelle, statt im fertigen Bild auszubrennen. Das Grundbild entsteht danach neu, so passen
            # Bild und Szenendaten genau zusammen und kein Regler bringt nachträglich andere Lichter hervor.
            if scene.shape != img_rgb.shape[:2]:
                scene = scene.resampled(img_rgb.shape[1], img_rgb.shape[0])
            # In voller Größe gehören die Szenendaten uns und werden überschrieben (bei 45 MP sind das 270 MB); aus dem
            # Zwischenspeicher sind sie schreibgeschützt
            shared = scene.base16.view()
            shared.flags.writeable = scene.private
            scene = scene.with_data(lens.apply(shared, corr["lens"], inplace=scene.private))
            img_rgb = scene.image(img_rgb if inplace and img_rgb.flags.writeable else None)
            inplace = True
            corr = {**corr, "lens": None}
    # [/feature:lenscorr]
    if scene is not None and scene.shape != img_rgb.shape[:2]:
        scene = scene.resized(img_rgb.shape[1], img_rgb.shape[0])
    # [feature:lenscorr]
    if corr.get("lens") and not simulate:
        from . import lens
        # Ohne wirksame Einstellung (etwa nur "camera": false) bleibt alles, wie es ist
        if lens.active(corr["lens"]):
            img_rgb = lens.apply(img_rgb, corr["lens"], inplace=inplace)  # gehört danach uns → darf überschrieben werden
            inplace = True
    # [/feature:lenscorr]
    # [feature:retouch]
    if corr.get("retouch") and not simulate:
        from . import retouch
        if not (inplace and img_rgb.flags.writeable):
            img_rgb = img_rgb.copy()
        if scene is not None and not _uses_scene(corr):
            scene = None
        if scene is not None:
            scene = scene.with_data(scene.base16 if scene.private else scene.base16.copy())
        # vor den Tonwerten: Masken sehen die Haut wie aufgenommen; die Szenendaten ändern sich im selben Verhältnis
        retouch.apply(img_rgb, corr["retouch"], scene=scene)
        inplace = True
    # [/feature:retouch]
    p = _Plan(corr, img_rgb, scene)
    h, w, long_edge = p.h, p.w, p.long_edge

    # 1) Großflächige Ebenen auf kleiner Fassung (bis GUIDE_EDGE exakt = Vollbild)
    f = min(1.0, GUIDE_EDGE / long_edge)
    small = img_rgb if f == 1.0 else cv2.resize(img_rgb, (round(w * f), round(h * f)), interpolation=cv2.INTER_AREA)
    hs, ws_ = small.shape[:2]
    mask_s = subject_mask(hs, ws_, p.region) if p.region else None
    p.scene_small = p.scene.resized(ws_, hs) if p.scene is not None else None
    local = haze = lin_s = None
    if p.local or p.dehaze:
        lin_s = (_light_scene(p, p.scene_small.lin_rows(), mask_s) if p.scene_small is not None
                 else tm.lin_from_srgb(_light(p, small, mask_s)))
    if p.dehaze:
        # Dunst zuerst: Tiefen und Lichter sollen das Bild ohne Dunst beurteilen
        haze = dz.Haze(lin_s, p.dehaze)
        lin_s = haze.apply_rows(lin_s, ws_, hs, 0, hs)
    if p.local:
        # Die Pyramide braucht nur die großen Helligkeitsverläufe; die Kanten kommen beim Übertragen aus dem Bild selbst
        ft = min(1.0, tm.LLF_EDGE / max(hs, ws_))
        local = _Local(p, lin_s if ft == 1.0 else cv2.resize(lin_s, (round(ws_ * ft), round(hs * ft)), interpolation=cv2.INTER_AREA))
    del lin_s
    L_s = luma(_lit(p, local, small, 0, hs, mask_s, haze))
    A_s, B_s = guided_coeffs(L_s, long_edge / 100.0 * f)
    del small, L_s

    # 2) Vollauflösung streifenweise
    # Jeder Streifen liest nur seine eigenen Eingabezeilen → Überschreiben in place ist sicher
    out = img_rgb if inplace and img_rgb.flags.writeable else np.empty((h, w, 3), np.uint8)
    for y0 in range(0, h, STRIP):
        y1 = min(h, y0 + STRIP)
        mask = subject_mask(h, w, p.region, y0, y1) if p.region else None
        L_in = (luma(img_rgb[y0:y1].astype(np.float32) * np.float32(1 / 255.0))
                if p.skin_guard else None)
        rgb = _lit(p, local, img_rgb, y0, y1, mask, haze)
        L = luma(rgb)
        base = _upsample_rows(A_s, w, h, y0, y1) * L + _upsample_rows(B_s, w, h, y0, y1)
        Ln = _tone(p, L, base)
        Ln = np.clip(Ln, 0.0, 1.0)
        ratio = np.clip(Ln / np.maximum(L, 1e-4), 0.0, 4.0)
        rgb = np.clip(rgb * ratio[..., None], 0.0, 1.0)
        rgb = _color(p, rgb, Ln / np.maximum(L_in, np.float32(0.02)) if p.skin_guard else None)
        out[y0:y1] = (rgb * 255.0 + 0.5).astype(np.uint8)

    if not simulate:
        amt = p.g["sharpen"] / 100.0 * 1.2
        if amt > 0:
            _sharpen_inplace(out, amt, long_edge)
        out = straighten(out, corr.get("crop", {}).get("straighten_deg", 0.0))
    return out
# [feature:photoprocess:else]
# from .develop_v1 import apply_corrections, lin_to_srgb, srgb_u8_to_lin  # noqa: F401
# [/feature:photoprocess]
