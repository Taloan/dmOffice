"""Dunst entfernen auf linearem Licht.

Dunst ist Streulicht der Luft: Je weiter eine Stelle entfernt ist, desto mehr von ihrem Licht geht verloren und desto
mehr Luftlicht kommt dazu:  I = J·t + A·(1 − t)   (J: Szene ohne Dunst, A: Farbe des Luftlichts, t: Durchsicht 0…1).

  1. Dunkelkanal (He, Sun, Tang 2009): In fast jedem kleinen Ausschnitt ohne Dunst ist irgendein Farbkanal fast schwarz.
     Was im Dunkelkanal an Helligkeit bleibt, ist Luftlicht. Daraus folgen A (hellste Stellen des Dunkelkanals) und t.
     Der Ausschnitt wird nicht um den Bildpunkt gelegt, sondern so, dass er ihn enthält und möglichst viel Dunst zeigt
     (Minimum, dann Maximum über das Fenster). Sonst gälte die Umgebung eines Mastes als so dunstfrei wie der Mast selbst,
     und um ihn herum bliebe ein heller Hof stehen.
  2. t wird kantengenau geglättet (lokales lineares Modell gegen die Helligkeit, wie beim Guided Filter) und so auch auf
     die volle Auflösung übertragen: einmal auf kleiner Fassung rechnen, dann zeilenweise anwenden.
  3. J = (I − A) / t + A. Der Regler wirkt als Exponent auf t (t = e^(−β·Entfernung): ein Exponent heißt „dichterer
     Dunst“). So bleibt die Wirkung nach der Entfernung gestaffelt: Nahes ändert sich kaum, die Ferne am meisten.
     Was die Farbe des Luftlichts hat (Himmel am Horizont, Wolken), ist kein verschleierter Gegenstand: Die Wirkung
     nimmt dorthin ab und ist bei Weiß null. Maß dafür ist derselbe Dunkelkanal, die Abnahme ist gleichmäßig und lang
     (AIR_FAR): So hängt alles an einer einzigen flachen Kurve, und ein glatter Himmel bekommt kein Band.
     Kein Kanal fällt unter einen Rest seines Wertes (KEEP), der Übergang dorthin ist weich.

Negative Werte legen Dunst darüber (gleichmäßig, mit der geschätzten Luftfarbe).
"""

from __future__ import annotations

import cv2
import numpy as np

POWER_MAX = 1.6       # Regler +100: Exponent auf die geschätzte Durchsicht
KEEP = 0.35           # Anteil, den jeder Kanal einer Stelle mindestens behält
T_MIN = 0.25          # kleinste Durchsicht: begrenzt die Verstärkung (und das Rauschen) in der Ferne
ADD_MAX = 0.14        # Regler −100: Anteil Luftlicht im Bild (wahrnehmungsnah gemischt)
AIR_SHARE = 0.001     # Anteil der Pixel, aus denen die Luftfarbe bestimmt wird
AIR_GAIN = 0.85       # Helligkeit des Luftlichts gegenüber diesen Pixeln
CHROMA = 0.5          # Anteil der Farbverstärkung des Modells; sonst bekämen fast graue Flächen einen Farbstich
AIR_FAR = 0.6         # Abstand unter der Luftfarbe (0…1), ab dem der Regler voll wirkt; bei reinem Weiß wirkt er nicht
PATCH = 80            # lange Kante / PATCH = Halbmesser des Dunkelkanal-Ausschnitts
SMOOTH = 2            # Glättung der Durchsicht in Ausschnitt-Halbmessern

_LUMA_M = np.array([0.2126, 0.7152, 0.0722], np.float32).reshape(1, 3)


def _guide(lin: np.ndarray) -> np.ndarray:
    """Führungsbild: Helligkeit, wahrnehmungsnah gestaucht (0…1)."""
    return np.sqrt(np.clip(cv2.transform(np.ascontiguousarray(lin, np.float32), _LUMA_M), 0.0, 1.0))


def _box(x: np.ndarray, r: int) -> np.ndarray:
    return cv2.blur(x, (2 * r + 1, 2 * r + 1), borderType=cv2.BORDER_REFLECT)


def _fit(g: np.ndarray, x: np.ndarray, r: int) -> tuple[np.ndarray, np.ndarray]:
    """Lokales lineares Modell x ≈ a·g + b (Guided Filter mit g als Führung)."""
    mean_g, mean_x = _box(g, r), _box(x, r)
    a = (_box(g * x, r) - mean_g * mean_x) / (_box(g * g, r) - mean_g * mean_g + np.float32(1e-3))
    return _box(a, r), _box(mean_x - a * mean_g, r)


class Haze:
    """Dunstschätzung eines Bildes. lin_small: lineares RGB (float32) der kleinen Fassung, amount: −1 … +1."""

    def __init__(self, lin_small: np.ndarray, amount: float):
        self.amount = float(np.clip(amount, -1.0, 1.0))
        self.active = self.amount != 0.0
        self.a = self.b = None
        self.air = np.ones(3, np.float32)
        if not self.active:
            return
        h, w = lin_small.shape[:2]
        r = max(2, round(max(h, w) / PATCH))
        kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (2 * r + 1, 2 * r + 1))
        dark = cv2.erode(lin_small.min(axis=2), kernel)
        # Luftfarbe: Mittel der Pixel mit dem hellsten Dunkelkanal (ausgebrannte Stellen zählen wie jede andere)
        n = min(dark.size, max(16, int(dark.size * AIR_SHARE)))
        idx = np.argpartition(dark.reshape(-1), -n)[-n:]
        air = lin_small.reshape(-1, 3)[idx].mean(axis=0)
        self.air = np.maximum(air * np.float32(AIR_GAIN), np.float32(0.02)).astype(np.float32)
        if self.amount < 0:
            return
        # Anteil des Luftlichts; über 1 ist die Stelle heller als das Luftlicht
        veil = cv2.dilate(cv2.erode((lin_small / self.air).min(axis=2), kernel), kernel)
        white = np.float32(1.0 / AIR_GAIN)
        full = np.clip((white - veil) / (white - np.float32(1.0 - AIR_FAR)), 0.0, 1.0)
        power = np.float32(self.amount * POWER_MAX)
        self.t_min = T_MIN ** float(power)
        t = np.clip(1.0 - veil, np.float32(T_MIN), 1.0) ** power
        t = 1.0 - (1.0 - t) * full
        # kantengenau geglättet (≈ a·Helligkeit + b in jedem Fenster): Kanten bleiben, Zeichnung wird nicht mitgenommen
        self.a, self.b = _fit(_guide(lin_small), t.astype(np.float32), max(1, round(SMOOTH * r)))

    def apply_rows(self, lin: np.ndarray, w: int, h: int, y0: int, y1: int) -> np.ndarray:
        """Zeilen y0…y1 der vollen Auflösung (lineares RGB) ohne bzw. mit zusätzlichem Dunst."""
        if not self.active:
            return lin
        if self.amount < 0:
            k = np.float32(-self.amount * ADD_MAX)
            return (np.sqrt(np.maximum(lin, 0.0)) * (1.0 - k) + np.sqrt(self.air) * k) ** 2
        sh, sw = self.a.shape
        xs = (np.arange(w, dtype=np.float32) + 0.5) * (sw / w) - 0.5
        ys = (np.arange(y0, y1, dtype=np.float32) + 0.5) * (sh / h) - 0.5
        mx, my = np.meshgrid(xs, ys)
        a = cv2.remap(self.a, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        b = cv2.remap(self.b, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        t = np.clip(a * _guide(lin) + b, np.float32(self.t_min), 1.0)[..., None]
        # Verhältnis neu/alt je Kanal; unter 1 läuft es weich gegen KEEP statt hart abzuschneiden
        eps = np.float32(1e-5)
        q = ((lin - self.air) / t + self.air) / np.maximum(lin, eps)
        y, ya = cv2.transform(lin, _LUMA_M)[..., None], np.float32(_LUMA_M[0] @ self.air)
        qy = ((y - ya) / t + ya) / np.maximum(y, eps)   # nur Helligkeit: alle Kanäle gleich, Farbton und Sättigung bleiben
        q = qy + (q - qy) * np.float32(CHROMA)
        k = np.float32(KEEP)
        return lin * np.where(q < 1.0, k + (1.0 - k) * np.exp((np.minimum(q, 1.0) - 1.0) / (1.0 - k)), q)
