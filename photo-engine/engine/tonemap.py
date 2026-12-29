"""Lokale Tonwertanpassung auf Szenenlicht (Tiefen, Lichter, Klarheit).

Arbeitsweise:
  1. Helligkeit als log2 der linearen Luminanz (Blendenstufen), bezogen auf Mittelgrau.
  2. Schnelle lokale Laplace-Pyramide (Paris, Hasinoff, Kautz 2011; Aubry u. a. 2014):
     großflächige Helligkeitsunterschiede folgen der Tonwertkurve, der Kontrast im
     Kleinen bleibt in Blendenstufen erhalten. Keine Säume, keine Umkehr an Kanten.
  3. Das Ergebnis ist eine Verstärkungskarte in Blendenstufen. Sie wird auf kleiner
     Fassung berechnet und kantengenau auf die volle Auflösung übertragen
     (lokales lineares Modell gegen die Helligkeit, wie beim Guided Filter).

Die Karte wird im Linearlicht auf RGB angewendet; die Wiedergabekurve (Kamera-Look)
kommt danach. So bekommen Lichter aus RAW-Daten ihre Zeichnung zurück.
"""

from __future__ import annotations

import copy

import cv2
import numpy as np

MID_GREY = 0.18
LOG_FLOOR = -14.0          # dunkelster Wert in Blendenstufen unter Weiß
SIGMA = 1.0                # Blendenstufen: darunter gilt ein Unterschied als Detail, darüber als Kante
SHADOW_EV = 1.1            # Tiefen +100: größte Anhebung (abgestimmt auf Lightroom, 24.12.2026)
HIGHLIGHT_EV = 1.0         # Lichter −100: größte Absenkung (abgestimmt auf Lightroom, 24.12.2026)
LLF_EDGE = 1024            # lange Kante der Fassung, auf der die Pyramide läuft
# Wirkungsbereiche in Blendenstufen um das Mittelgrau des Bildes
SHADOW_ON = (-0.3, -2.4)    # Tiefen setzen ein … wirken voll
SHADOW_FADE = (-2.0, -4.5) # zum Schwarz hin klingt die Anhebung ab …
SHADOW_KEEP = 0.25         # … bis auf diesen Anteil: Schwarz bleibt schwarz
HIGHLIGHT_ON = -1.0        # Lichter setzen ein
HIGHLIGHT_FULL = 0.85      # … und wirken voll bei diesem Anteil der Strecke Mittelgrau → Weiß
HIGHLIGHT_FADE = 1.1       # Blendenstufen unter dem Rand der Daten, ab denen die Wirkung wieder abklingt

_LUMA = np.array([0.2126, 0.7152, 0.0722], np.float32)
_LUMA_M = _LUMA.reshape(1, 3)


def _luma(rgb: np.ndarray) -> np.ndarray:
    """Luminanz eines float32-Bildes (H×W×3 → H×W)."""
    return cv2.transform(np.ascontiguousarray(rgb, np.float32), _LUMA_M)


def log_luma(lin_rgb: np.ndarray) -> np.ndarray:
    """log2 der Luminanz eines linearen RGB-Bildes (float32)."""
    return np.log2(np.maximum(_luma(lin_rgb), np.float32(2.0 ** LOG_FLOOR)))


def _smooth(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


class ToneCurve:
    """Kurve m(l) in Blendenstufen: Verschiebung je Szenenhelligkeit.

    shadows, highlights: −1 … +1 (Reglerwert / 100). anchor: log2 des Mittelgraus des Bildes.
    Die Kurve bleibt streng steigend (Steigung ≥ 0,35), auch bei beiden Reglern am Anschlag.
    """

    def __init__(self, shadows: float = 0.0, highlights: float = 0.0, anchor: float = float(np.log2(MID_GREY)),
                 white: float = 0.0, clip: float = 0.0):
        self.clip = float(clip)
        self.sh = float(np.clip(shadows, -1.0, 1.0)) * SHADOW_EV
        self.hl = float(np.clip(highlights, -1.0, 1.0)) * HIGHLIGHT_EV
        self.anchor = float(anchor)
        # Abstand Mittelgrau → Weiß: darüber liegt nur noch Spitzlicht
        self.span_hi = max(1.2, float(white) - self.anchor)
        self._lut_x = np.linspace(LOG_FLOOR - 1.0, 6.0, 2101, dtype=np.float32)
        self._lut_y = self._build(self._lut_x)

    def _offset(self, l: np.ndarray) -> np.ndarray:
        x = l - np.float32(self.anchor)
        # Tiefen: stärkste Wirkung rund 2 Stufen unter Mittelgrau; zum Schwarz hin klingt sie ab,
        # damit Schwarz schwarz bleibt (tiefstes Schwarz behält ein Viertel der Anhebung)
        ws = _smooth(SHADOW_ON[0], SHADOW_ON[1], x) * (1.0 - (1.0 - SHADOW_KEEP) * _smooth(SHADOW_FADE[0], SHADOW_FADE[1], x))
        # Lichter: setzen knapp unter Mittelgrau ein und sind am Rand der Daten wieder null:
        # reines Weiß bleibt weiß, alles darunter rückt zusammen und bekommt Zeichnung
        wh = _smooth(HIGHLIGHT_ON, self.span_hi * HIGHLIGHT_FULL, x) * (1.0 - _smooth(self.clip - HIGHLIGHT_FADE, self.clip, l))
        return np.float32(self.sh) * ws + np.float32(self.hl) * wh

    def _build(self, x: np.ndarray) -> np.ndarray:
        y = x + self._offset(x)
        # Steigung begrenzen → streng steigend
        d = np.maximum(np.diff(y), np.float32(0.35) * np.diff(x))
        i0 = int(np.argmin(np.abs(x - self.anchor)))
        up = y[i0] + np.concatenate([[0.0], np.cumsum(d[i0:])])
        down = y[i0] - np.concatenate([[0.0], np.cumsum(d[:i0][::-1])])[::-1]
        return np.concatenate([down[:-1], up]).astype(np.float32)

    def __call__(self, l: np.ndarray) -> np.ndarray:
        return np.interp(l, self._lut_x, self._lut_y).astype(np.float32)

    @property
    def identity(self) -> bool:
        return self.sh == 0.0 and self.hl == 0.0


def _gauss_pyramid(img: np.ndarray, levels: int) -> list[np.ndarray]:
    pyr = [img]
    for _ in range(levels - 1):
        pyr.append(cv2.pyrDown(pyr[-1]))
    return pyr


def _levels_for(h: int, w: int) -> int:
    n = 1
    while min(h, w) >= 8 and n < 12:
        h, w = (h + 1) // 2, (w + 1) // 2
        n += 1
    return n


def local_laplacian(l: np.ndarray, curve: ToneCurve, detail: float = 1.0, sigma: float = SIGMA) -> np.ndarray:
    """Schnelle lokale Laplace-Pyramide auf log2-Luminanz. Rückgabe: neue log2-Luminanz.

    Für jede Stützhelligkeit g wird das Bild umgebildet zu
        r_g(i) = m(g) + t·detail·(i − g) + (1 − t)·(m(i) − m(g)),   t = exp(−(i − g)² / 2σ²)
    Nahe g (Detail) bleibt der Unterschied in Blendenstufen erhalten, weit weg (Kante)
    folgt er der Kurve. Die Laplace-Koeffizienten jeder Ebene werden je Pixel zwischen den
    Stützhelligkeiten interpoliert, gewählt nach der Gauß-Pyramide des Eingangs.
    """
    h, w = l.shape
    levels = _levels_for(h, w)
    gp = _gauss_pyramid(l, levels)
    lo, hi = float(l.min()), float(l.max())
    if hi - lo < 1e-3:
        return curve(l)
    step = min(sigma, 1.0)
    k_n = max(2, int(np.ceil((hi - lo) / step)) + 1)
    step = (hi - lo) / (k_n - 1)
    m_l = curve(l)
    out = [np.zeros_like(g) for g in gp]
    idx = [(g - np.float32(lo)) * np.float32(1.0 / step) for g in gp]
    inv2s2 = np.float32(1.0 / (2.0 * sigma * sigma))
    for k in range(k_n):
        g = np.float32(lo + k * step)
        m_g = np.float32(curve(np.array([g], np.float32))[0])
        d = l - g
        t = np.exp(-(d * d) * inv2s2)
        r = m_g + t * (np.float32(detail) * d) + (1.0 - t) * (m_l - m_g)
        rp = _gauss_pyramid(r, levels)
        for lv in range(levels):
            wgt = np.maximum(0.0, 1.0 - np.abs(idx[lv] - np.float32(k)))
            if lv == levels - 1:
                out[lv] += wgt * rp[lv]
            else:
                hh, ww = rp[lv].shape
                out[lv] += wgt * (rp[lv] - cv2.pyrUp(rp[lv + 1], dstsize=(ww, hh)))
    res = out[-1]
    for lv in range(levels - 2, -1, -1):
        hh, ww = out[lv].shape
        res = cv2.pyrUp(res, dstsize=(ww, hh)) + out[lv]
    return res


def _box(x: np.ndarray, r: int) -> np.ndarray:
    return cv2.blur(x, (2 * r + 1, 2 * r + 1), borderType=cv2.BORDER_REFLECT)


def gain_model(l_small: np.ndarray, gain_small: np.ndarray, radius: int = 3, eps: float = 0.02):
    """Lokales lineares Modell gain ≈ A·l + B (Guided Filter mit l als Führung)."""
    mean_l, mean_g = _box(l_small, radius), _box(gain_small, radius)
    cov = _box(l_small * gain_small, radius) - mean_l * mean_g
    var = _box(l_small * l_small, radius) - mean_l * mean_l
    a = cov / (var + np.float32(eps))
    b = mean_g - a * mean_l
    return _box(a, radius), _box(b, radius)


class LocalTone:
    """Verstärkungskarte für ein Bild: einmal auf kleiner Fassung rechnen, dann zeilenweise anwenden."""

    def __init__(self, lin_small: np.ndarray, shadows: float, highlights: float, clarity: float = 0.0,
                 anchor: float | None = None, white: float = 0.0):
        l = log_luma(lin_small)
        if anchor is None:
            anchor = float(np.log2(MID_GREY))
        self.curve = ToneCurve(shadows, highlights, anchor, white)
        self.active = not self.curve.identity or clarity != 0.0
        self.a = self.b = None
        if self.active:
            out = local_laplacian(l, self.curve, detail=1.0 + 0.6 * float(clarity))
            self.gain_small = out - l
            self.a, self.b = gain_model(l, self.gain_small)

    def gain_rows(self, l_rows: np.ndarray, w: int, h: int, y0: int, y1: int) -> np.ndarray:
        """Verstärkung (Blendenstufen) für die Zeilen y0…y1 der vollen Auflösung."""
        sh, sw = self.a.shape
        xs = (np.arange(w, dtype=np.float32) + 0.5) * (sw / w) - 0.5
        ys = (np.arange(y0, y1, dtype=np.float32) + 0.5) * (sh / h) - 0.5
        mx, my = np.meshgrid(xs, ys)
        a = cv2.remap(self.a, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        b = cv2.remap(self.b, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        return a * l_rows + b


def apply_gain(lin_rgb: np.ndarray, gain_ev: np.ndarray, sat_keep: float = 0.82) -> np.ndarray:
    """Verstärkung im Linearlicht; stark aufgehellte Stellen behalten nur einen Teil der Buntheit.

    Reines Hochskalieren macht aufgehellte Schatten bunter, als sie wirken sollen (und Farbrauschen
    sichtbar). Ab zwei Blendenstufen Anhebung bleibt deshalb nur der Anteil sat_keep der Buntheit.
    """
    y = _luma(lin_rgb)
    f = cv2.exp(np.ascontiguousarray(gain_ev, np.float32) * np.float32(np.log(2.0)))
    s = 1.0 - (1.0 - np.float32(sat_keep)) * np.clip(gain_ev * np.float32(0.5), 0.0, 1.0)
    # Farbe = Abstand zur Luminanz; aufgehellt wird die Luminanz ganz, der Abstand nur zum Teil
    fs = f * s
    out = lin_rgb * fs[..., None]
    out += (y * (f - fs))[..., None]
    return out


def to_gamut(lin_rgb: np.ndarray, luma: np.ndarray | None = None) -> np.ndarray:
    """Werte über Weiß zur Luminanz hin entsättigen statt je Kanal abzuschneiden (keine Farbstiche in Lichtern).
    luma: Gewichte der Kanäle für die Helligkeit, wenn lin_rgb kein sRGB ist (Kamerafarben)."""
    mx = lin_rgb.max(axis=2)
    if float(mx.max()) <= 1.0:
        return np.clip(lin_rgb, 0.0, 1.0)
    y = _luma(lin_rgb) if luma is None else cv2.transform(np.ascontiguousarray(lin_rgb, np.float32), np.asarray(luma, np.float32).reshape(1, 3))
    y = np.clip(y, 0.0, 1.0)
    t = np.where(mx > 1.0, (1.0 - y) / np.maximum(mx - y, np.float32(1e-6)), np.float32(1.0)).astype(np.float32)
    y = y[..., None]
    return np.clip(y + (lin_rgb - y) * np.clip(t, 0.0, 1.0)[..., None], 0.0, 1.0)


# ---------------------------------------------------------------- Szenendaten eines RAW

_LUT16_LIN: np.ndarray | None = None


def _lut16_lin() -> np.ndarray:
    """16-Bit-sRGB-Wert → lineares Licht (65536 Stützstellen, einmal berechnet)."""
    global _LUT16_LIN
    if _LUT16_LIN is None:
        x = np.arange(65536, dtype=np.float64) / 65535.0
        _LUT16_LIN = np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4).astype(np.float32)
    return _LUT16_LIN


def lin_from_srgb(x: np.ndarray) -> np.ndarray:
    """sRGB-kodierte Werte (float 0…1) → lineares Licht, über dieselbe Tabelle."""
    return _lut16_lin()[(np.clip(x, 0.0, 1.0) * np.float32(65535.0) + np.float32(0.5)).astype(np.int32)]


def _enc(x: np.ndarray) -> np.ndarray:
    x = np.clip(x, 0.0, 1.0)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(x, 1 / 2.4) - 0.055).astype(np.float32)


_ENC_N = 65536
_ENC_LUT: np.ndarray | None = None


def _enc_lut(x: np.ndarray) -> np.ndarray:
    """Wie _enc für Werte 0…1, über eine Tabelle (Wurzel als Index: fein in den Tiefen, wo sRGB steil ist)."""
    global _ENC_LUT
    if _ENC_LUT is None:
        _ENC_LUT = _enc((np.arange(_ENC_N, dtype=np.float64) / (_ENC_N - 1)) ** 2)
    return _ENC_LUT[(np.sqrt(x) * np.float32(_ENC_N - 1) + np.float32(0.5)).astype(np.int32)]


def _enc_wide(x: np.ndarray) -> np.ndarray:
    """Wie _enc, auch für Werte über 1 (die sRGB-Kurve einfach fortgesetzt)."""
    x = np.maximum(x, 0.0)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(x, 1 / 2.4) - 0.055).astype(np.float32)


def _dec_wide(x: np.ndarray) -> np.ndarray:
    """Umkehrung von _enc_wide."""
    x = np.maximum(x, 0.0)
    return np.where(x <= 0.04045, x / 12.92, np.power((x + 0.055) / 1.055, 2.4)).astype(np.float32)


def _dec(x: np.ndarray) -> np.ndarray:
    x = np.clip(x, 0.0, 1.0)
    return np.where(x <= 0.04045, x / 12.92, np.power((x + 0.055) / 1.055, 2.4)).astype(np.float32)


NEAR_WHITE = (0.90, 0.97)   # Wiedergabehelligkeit, ab der beim Abdunkeln die Szenendaten die Abstufung liefern … ganz liefern
NEAR_WHITE_EV = 0.5         # Blendenstufen Abdunklung, über die das einsetzt (der erste Reglerschritt ändert nichts sprunghaft)
OVER_SCENE = 0.25    # Überlauf über Weiß im Grundbild, ab dem beim Abdunkeln die Farbe ganz aus den Szenendaten kommt …
OVER_DARKER = 0.25   # … und Überlauf, bei dem sie dann zur Hälfte wie je Kanal wiedergegeben wird (im Grundbild OVER_SOFT)
OVER_SOFT = 0.06      # Überlauf über Weiß, bei dem eine Farbe mit ausgebranntem Kanal zur Hälfte wie je Kanal wiedergegeben wird
STRONG = (0.2, 0.4)    # Buntheit (1 − kleinster/größter Kanal), ab der eine zu helle Farbe blasser wird … ganz so behandelt wird
NEAR_PALE = 0.92      # Wiedergabehelligkeit, ab der das auch für blasse Farben gilt: fast Weiß gibt die Kamera weiß wieder
PALE = 0.7            # Anteil der fehlenden Helligkeit, den zu helle Farben als Weiß bekommen (abgeglichen mit Kamerabildern)
CURVE_SPREAD = 0.35   # Fensterbreite der geglätteten Wiedergabekurve, bezogen auf die Helligkeit …
CURVE_WINDOW = (0.012, 0.18)   # … und ihre Grenzen


def _smooth_curve(curve: np.ndarray) -> np.ndarray:
    """Wiedergabekurve mit gleichmäßiger Steigung.

    Die Kurve entsteht aus dem Vergleich zweier Helligkeitsverteilungen. Wo das Bild kaum Pixel hat (etwa zwischen Landschaft
    und Himmel), springt sie steil. Das stört nicht, solange dort niemand liegt. Rückt ein Regler einen glatten Verlauf in
    so eine Lücke, entsteht aus dem Sprung ein Rand. Hier ist die Steigung über ein Fenster gemittelt.
    """
    n = len(curve)
    x = np.linspace(0.0, 1.0, n)
    y = np.maximum.accumulate(np.asarray(curve, np.float64))
    for _ in range(2):
        r = np.clip(CURVE_SPREAD * x, *CURVE_WINDOW)
        a, b = np.maximum(x - r, 0.0), np.minimum(x + r, 1.0)
        d = (np.interp(b, x, y) - np.interp(a, x, y)) / (b - a)
        y = y[0] + np.concatenate([[0.0], np.cumsum((d[1:] + d[:-1]) * 0.5)]) / (n - 1)
    return y.astype(np.float32)


class Scene:
    """Das, was die Kamera aufgenommen hat, vor der Wiedergabekurve.

    base16: aufrechtes RGB in 16 Bit (sRGB-Gamma, Belichtung wie aufgenommen). curve: Wiedergabekurve der Kamera
    (Luminanz 0…1 → 0…1, auf sRGB-kodierten Werten). Tonwertänderungen greifen auf diese Daten zu und nicht auf das
    fertige 8-Bit-Bild: In den Lichtern steckt dort noch Zeichnung, die die Wiedergabekurve zusammendrückt.

    matrix: base16 liegt in den Farben des Sensors (nach dem Weißabgleich), matrix rechnet sie nach sRGB (linear). Der Sensor
    zeichnet Farben auf, die kräftiger sind, als sRGB sie bei dieser Helligkeit fassen kann: Bei Kerzenschein reicht sRGB-Rot
    bis zum Anderthalbfachen von Weiß, lange bevor ein Kanal des Sensors ausbrennt. In sRGB gespeichert wären diese Farben
    schon blass (zur Helligkeit hin entsättigt), und beim Abdunkeln käme statt Orange ein lachsfarbener Fleck mit Rand hervor.
    In den Farben des Sensors passt alles Aufgezeichnete in den Wertebereich. lin_rows liefert daraus sRGB, das über 1 reicht.
    """

    def __init__(self, base16: np.ndarray, curve: np.ndarray, grid: np.ndarray | None = None,
                 matrix: np.ndarray | None = None):
        self.base16 = base16
        self.matrix = None if matrix is None else np.ascontiguousarray(matrix, np.float32)
        self.grid = grid  # Farben der Kamera (camlook), greift nach der Kurve
        self.curve = np.asarray(curve, np.float32)
        self.smooth = _smooth_curve(self.curve)
        # Das Grundbild wurde nach der Wiedergabekurve verändert (verkleinert, retuschiert): dann bleibt der Unterschied erhalten
        self.from_image = False
        # base16 gehört nur diesem Bild und darf überschrieben werden (nicht aus dem Zwischenspeicher)
        self.private = False
        self._above = None
        n = len(self.curve)
        grid = np.linspace(0.0, 1.0, n, dtype=np.float32)
        # Szenenhelligkeit, die mittelhell bzw. fast weiß wiedergegeben wird (Bezug für Tiefen und Lichter)
        mono = np.maximum.accumulate(self.curve)
        mid = float(_dec(np.array([np.interp(0.46, mono, grid)], np.float32))[0])
        white = float(_dec(np.array([np.interp(0.97, mono, grid)], np.float32))[0])
        self.anchor = float(np.log2(max(mid, 1e-4)))
        self.white = float(np.log2(max(white, 1e-4)))

    @property
    def shape(self) -> tuple[int, int]:
        return self.base16.shape[:2]

    def resized(self, w: int, h: int) -> "Scene":
        if (h, w) == self.shape:
            return self
        return self.with_data(cv2.resize(self.base16, (w, h), interpolation=cv2.INTER_AREA))

    def resampled(self, w: int, h: int) -> "Scene":
        """Wie resized, aber mit demselben Filter wie die Vorschau: für Szenendaten, aus denen das Grundbild neu entsteht."""
        from PIL import Image
        out = np.empty((h, w, 3), np.uint16)
        for c in range(3):
            im = Image.fromarray(self.base16[..., c].astype(np.float32)).resize((w, h), Image.LANCZOS, reducing_gap=2.0)
            out[..., c] = np.clip(np.asarray(im) + np.float32(0.5), 0, 65535)
        return self.with_data(out)

    def with_data(self, base16: np.ndarray) -> "Scene":
        """Dieselbe Szene mit anderen Bilddaten (verkleinert, entzerrt); sie gehören dem Aufrufer allein."""
        s = copy.copy(self)
        s.base16, s.from_image, s.private = base16, True, True
        return s

    def lin_rows(self, y0: int = 0, y1: int | None = None) -> np.ndarray:
        """Lineares Licht der Zeilen y0…y1 in sRGB (float32, 1,0 = Sättigung des Sensors). Mit matrix reichen kräftige helle
        Farben in einzelnen Kanälen über 1 hinaus."""
        lin = _lut16_lin()[self.base16[y0:y1]]
        if self.matrix is not None:
            lin = cv2.transform(lin, self.matrix)
            np.maximum(lin, 0.0, out=lin)
        return lin

    @staticmethod
    def _colour(lin: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """(Farbe, Helligkeit) für _render: sRGB-kodiert. Die Helligkeit ist die der in den Farbraum eingepassten Farbe.
        Reicht ein Kanal über Weiß hinaus, behält die Farbe trotzdem ihre Verhältnisse (bei dieser Helligkeit, Kanäle über 1):
        Erst _render entscheidet, was davon bei der Zielhelligkeit zu sehen ist. Eingepasst wäre sie hier schon blass."""
        f = _enc_lut(to_gamut(lin))
        y = _luma(f)
        over = (lin[..., 0] > 1.0) | (lin[..., 1] > 1.0) | (lin[..., 2] > 1.0)
        if over.any():
            true = _enc_wide(lin[over])
            true *= (y[over] / np.maximum(true @ _LUMA, np.float32(1e-5)))[:, None]
            f[over] = true
        return f, y

    def _rows(self, y0: int = 0, y1: int | None = None) -> tuple[np.ndarray, np.ndarray]:
        """(Farbe, Helligkeit) der unveränderten Szenendaten, Zeilen y0…y1."""
        if self.matrix is None:
            old = self.base16[y0:y1].astype(np.float32) * np.float32(1 / 65535.0)
            return old, _luma(old)
        return self._colour(self.lin_rows(y0, y1))

    def above(self, exposure) -> np.ndarray:
        """Belichtungswert der Filmkurve (exposure.scene_of) je Szenenhelligkeit, auch dort, wo die Wiedergabe schon weiß ist.

        Die Filmkurve kennt nur das fertige Bild: Fast-Weiß und Weiß liegen dort eine ganze Blendenstufe auseinander, und was die
        Wiedergabekurve zu Weiß zusammengeschoben hat, ist für sie eine einzige Helligkeit. Die Szenendaten reichen weiter, bis
        zur Sättigung des Sensors. Ab NEAR_WHITE folgt der Wert deshalb der Szenenhelligkeit, gleichmäßig in Blendenstufen bis
        zur Sättigung, die wie bisher dem Weiß der Filmkurve entspricht."""
        if self._above is None:
            x = np.linspace(0.0, 1.0, len(self.curve), dtype=np.float32)
            d = np.maximum.accumulate(self.curve)
            s = np.asarray(exposure.scene_of(d), np.float32)
            j = int(np.searchsorted(d, NEAR_WHITE[0]))
            light = np.maximum(_dec(x), np.float32(1e-6))
            if 0 < j < len(d) - 1 and light[j] < 0.999 and 0.0 < s[j] < 1.0:
                power = np.log(1.0 / s[j]) / np.log(1.0 / light[j])
                s[j:] = s[j] * (light[j:] / light[j]) ** np.float32(power)
            self._above = s
        return self._above

    def display(self, lin: np.ndarray, y0: int = 0, y1: int | None = None, img: np.ndarray | None = None,
                exposure=None) -> np.ndarray:
        """Wiedergabe der geänderten Zeilen y0…y1: Farbverhältnisse bleiben, Überlauf läuft zu Weiß aus.
        Rückgabe sRGB-kodiert, float32 0…1.

        Die Luminanz ist die des Grundbilds plus die Änderung auf der geglätteten Kurve. Ohne Änderung am Licht entsteht
        so genau das Grundbild, und kein Regler schiebt einen Verlauf über eine Steilstelle der Kamerakurve.
        img: dieselben Zeilen des Grundbilds (uint8), gebraucht wenn from_image gesetzt ist. Was es von der Wiedergabe der
        unveränderten Szenendaten unterscheidet (Schärfe der Verkleinerung, Retusche), bleibt in jedem Farbkanal erhalten.
        exposure: Belichtung als Kurve auf dem fertigen Bild (develop._Exposure), wird hier gleich angewendet.

        Beim Abdunkeln macht diese Kurve aus den hellsten Stellen wieder Abstufungen. Aus dem fertigen Bild kann sie die nicht
        holen: Dort ist alles Helle zu Weiß zusammengeschoben, der Rand der weißen Fläche würde zur Stufe, und der kleinste
        Farbstich in Fast-Weiß wüchse auf ein Vielfaches. Nahe Weiß kommen Helligkeit und Farbe deshalb aus den Szenendaten:
        die Helligkeit über above(), die Farbe so, wie die Szene bei dieser Helligkeit wiedergegeben wird. Was die Stelle im
        Grundbild von der reinen Wiedergabe unterscheidet (Farben der Kamera, Schärfe der Verkleinerung), wandert mit ihr mit:
        Weiß hat dort keine Abweichung und bleibt so bei jeder Belichtung neutral.

        Dasselbe gilt für kräftige helle Farben, deren hellster Kanal im Grundbild über Weiß hinausreicht (Kerzenschein,
        Abendhimmel an der Sonne). Das Grundbild zeigt sie blasser und zum Nachbarton verschoben, Orange etwa als Gelb. Dunkelte
        die Kurve dieses Gelb ab, bliebe es Gelb bis Oliv, während gleich daneben, nahe Weiß, die Farbe der Szene erscheint:
        Um die Lichtquelle stünde ein oranger Ring. Je weiter der Kanal übergelaufen ist, desto mehr kommt die Farbe deshalb
        auch hier aus den Szenendaten, und der Wechsel zum Nachbarton setzt beim Abdunkeln weich ein (OVER_DARKER)."""
        f, y = self._colour(lin)
        top = len(self.curve) - 1
        old, old_y = self._rows(y0, y1)
        was = np.clip((old_y * top).astype(np.int32), 0, top)
        yn = self.curve[was] + self.smooth[np.clip((y * top).astype(np.int32), 0, top)] - self.smooth[was]
        np.clip(yn, 0.0, 1.0, out=yn)
        near = None
        if exposure is not None and exposure.ev < 0.0:
            # hellster Kanal bei der Helligkeit des Grundbilds: über 1,0 hat die Wiedergabe ihn abgeschnitten
            over = np.maximum(np.maximum(f[..., 0], f[..., 1]), f[..., 2]) * (yn / np.maximum(y, np.float32(1e-5)))
            near = (yn > np.float32(NEAR_WHITE[0])) | (over > 1.0)
            if near.any():
                part, part_y, part_yn, over = f[near], y[near], yn[near], over[near]
            else:
                near = None
        f = self._render(f, y, yn)
        if self.from_image and img is not None:
            f -= self._render(old, old_y, self.curve[was])
            f += img.astype(np.float32) * np.float32(1 / 255.0)
            np.clip(f, 0.0, 1.0, out=f)
        if exposure is None:
            return f
        if near is not None:
            own = f[near] - self._render_points(part, part_y, part_yn, grid=False)
        f = exposure.channels(f)
        if near is not None:
            w = _smooth(NEAR_WHITE[0], NEAR_WHITE[1], part_yn)
            s = exposure.scene_of(part_yn)
            s += w * (self.above(exposure)[np.clip((part_y * top).astype(np.int32), 0, top)] - s)
            goal = exposure.shown(s)
            q = self._render_points(part, part_y, goal, grid=False, soft=OVER_DARKER)
            q += own * (goal / np.maximum(part_yn, np.float32(1e-4)))[:, None]
            np.clip(q, 0.0, 1.0, out=q)
            w = np.maximum(w, _smooth(1.0, 1.0 + OVER_SCENE, over))
            w *= np.float32(min(1.0, -exposure.ev / NEAR_WHITE_EV))
            was_f = f[near]
            f[near] = was_f + w[:, None] * (q - was_f)
        return f

    def _render_points(self, f: np.ndarray, y: np.ndarray, yn: np.ndarray, grid: bool = True, width: int = 1024,
                       soft: float = OVER_SOFT) -> np.ndarray:
        """_render für einzelne Bildpunkte (N×3), als Bild mit fester Breite gerechnet; f bleibt unverändert."""
        n = len(f)
        pad = -n % width
        f, y, yn = (np.concatenate([v, np.ones((pad,) + v.shape[1:], np.float32)]) for v in (f, y, yn))
        return self._render(f.reshape(-1, width, 3), y.reshape(-1, width), yn.reshape(-1, width), grid, soft).reshape(-1, 3)[:n]

    def _render(self, f: np.ndarray, y: np.ndarray, yn: np.ndarray, grid: bool = True,
                soft: float = OVER_SOFT) -> np.ndarray:
        """Luminanz y von f auf yn bringen (Farbverhältnisse bleiben), dann die Farben der Kamera.

        Reicht ein Kanal danach über Weiß hinaus, rückt die Farbe dorthin, wo sie landet, wenn die Kurve auf jeden Kanal für sich
        wirkt - gerade so weit, dass der hellste Kanal passt. So geben Kameras helle Farben wieder: Himmelsblau und Türkis
        werden blasser und behalten Zeichnung, statt zu einer Farbe zusammenzulaufen, kräftiges Gelb bleibt gelb. Was danach an
        Helligkeit fehlt, kommt größtenteils (PALE) als Weiß dazu. Blasse Farben
        bleiben davon ausgenommen (STRONG, NEAR_PALE): Ein fast weißer, warmer Himmel verlöre sonst Farbe und Verlauf.
        soft: Überlauf, bei dem eine Farbe mit ausgebranntem Kanal zur Hälfte dort angekommen ist."""
        gain = yn / np.maximum(y, np.float32(1e-5))
        over = np.maximum(np.maximum(f[..., 0], f[..., 1]), f[..., 2]) * gain > 1.0  # viel schneller als max(axis=2)
        if over.any():
            part, k = f[over], gain[over][:, None]
            last = len(self.curve) - 1
            each = self.curve[np.clip((part * last).astype(np.int32), 0, last)]
            # Die Kurve je Kanal ergibt die Farbe bei der Helligkeit des Grundbilds. Ist das Ziel dunkler (Belichtung, Lichter),
            # gilt sie im selben Verhältnis dunkler: Sonst zöge sie die Stelle über ihr Ziel, und um eine abgedunkelte
            # Lichtquelle stünde ein heller Ring, wo die kräftige Farbe der Umgebung an Weiß stößt.
            each *= (yn[over] / np.maximum(self.curve[np.clip((y[over] * last).astype(np.int32), 0, last)], np.float32(1e-4)))[:, None]
            part = part * k
            top, end = part.max(axis=1, keepdims=True), each.max(axis=1, keepdims=True)
            # Liegt das Ziel selbst an Weiß (ein Kanal der Szene ist ausgebrannt), gäbe es keinen Anteil, der passt: Die Farbe
            # spränge beim kleinsten Überlauf ganz dorthin, und aus einem glatten Himmel würde ein Band. Der Anteil wächst
            # deshalb mit dem Überlauf, der Rest wird abgeschnitten.
            end = np.minimum(end, np.float32(1.0 - soft))
            # Blasse Farben, deren hellster Kanal gerade an Weiß stößt (heller Abendhimmel), bleiben, wie sie sind: Der Kanal
            # wird abgeschnitten, der Farbton verschiebt sich dabei kaum. Blasser wird nur, was kräftig ist (sonst kippte Orange
            # nach Gelb, Türkis nach Weiß-Blau) oder schon fast weiß wiedergegeben wird; beides setzt weich ein.
            strong = 1.0 - part.min(axis=1, keepdims=True) / top
            far = np.maximum(_smooth(STRONG[0], STRONG[1], strong), _smooth(NEAR_PALE, 1.0, yn[over][:, None]))
            part += (each - part) * (np.clip((top - 1.0) / (top - end), 0.0, 1.0) * far)
            np.clip(part, 0.0, 1.0, out=part)
            now = part @ _LUMA[:, None]
            part += (1.0 - part) * np.clip((yn[over][:, None] - now) / np.maximum(1.0 - now, np.float32(1e-4)), 0.0, 1.0) * (np.float32(PALE) * far)
        f *= gain[..., None]
        if over.any():
            f[over] = part
        np.clip(f, 0.0, 1.0, out=f)
        if grid and self.grid is not None:
            from .camlook import apply_grid
            f = apply_grid(f, self.grid)
        return f

    def image(self, out: np.ndarray | None = None, rows: int = 256) -> np.ndarray:
        """Grundbild (uint8) aus den Szenendaten, wie sie jetzt sind. Danach gehören beide genau zusammen."""
        h, w = self.shape
        out = np.empty((h, w, 3), np.uint8) if out is None else out
        top = len(self.curve) - 1
        for y0 in range(0, h, rows):
            f, y = self._rows(y0, y0 + rows)
            f = self._render(f, y, self.curve[np.clip((y * top).astype(np.int32), 0, top)])
            out[y0:y0 + rows] = (f * np.float32(255.0) + np.float32(0.5)).astype(np.uint8)
        self.from_image = False
        return out
