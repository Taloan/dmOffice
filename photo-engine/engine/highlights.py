"""Lichter eines RAW mit teilweise ausgebrannten Farbkanälen (Fassung 2).

Nach dem Weißabgleich endet jeder Farbkanal an einer anderen Stelle: Grün brennt bei Tageslicht zuerst aus, Rot und Blau
reichen eine Blendenstufe weiter. LibRaw („Blend“) entsättigt jede Farbe, die über das Ende des ersten Kanals hinausragt, auch
wenn der Sensor sie ganz aufgezeichnet hat. Warmes Holz im Lampenlicht wird so rosa-weiß, mit einem Rand, wo es beginnt.

Hier zählt, welcher Kanal wirklich ausgebrannt ist. Von ihm ist nur bekannt, dass er mindestens so hell war. Blieben die
ausgebrannten Kanäle an ihrem Ende stehen, läge um jede Lichtquelle eine blasse, gleichmäßig helle Platte mit hartem Rand:
Dort hören zwei Kanäle auf zu steigen, während der dritte weiterläuft. Der ausgebrannte Kanal setzt deshalb die Farbe fort,
die die helle Umgebung kurz vor dem Ausbrennen hatte (around): Lampenschein bleibt warm und wird zur Mitte hin heller. Je
näher auch der letzte Kanal seinem Ende kommt, desto heller und blasser wird die Stelle, und wo alle Kanäle ausgebrannt
sind, ist sie weiß. Was der Sensor ganz aufgezeichnet hat, bleibt unverändert.
"""

from __future__ import annotations

import cv2
import numpy as np

from .tonemap import _LUMA, _enc_lut, _lut16_lin, _smooth, to_gamut

STRIP = 256
CLIP_FROM, CLIP_FULL = 0.90, 0.99   # Anteil der Sättigung, ab dem ein Kanal als ausgebrannt zu zählen beginnt … ganz zählt
LAST_FROM = 0.80                    # … und ab dem der letzte noch zeichnende Kanal spätestens zu Weiß hin läuft
AROUND_EDGE = 768                   # lange Kante der Karte mit der Farbe der hellen Umgebung …
AROUND_SAMPLE = 3000                # … gelesen aus höchstens so vielen Bildpunkten je Kante
AROUND_FULL = 0.02                  # Anteil heller Bildpunkte in einem Feld der Karte, ab dem es allein für sich spricht
AROUND_KEEP = 0.95                  # Vertrauen in eine Farbe von weiter weg, je Verdopplung der Entfernung
AROUND_BLUR = 0.6                   # Glättung der Karte in Feldern
LEAVE = 2.0                         # Verhältnis, ab dem ein ausgebrannter Kanal für die Schätzung der anderen nicht mehr zählt
ROLL = 1.5                          # Form des Auslaufs zu Weiß: 1 = gleichmäßig in Blendenstufen, größer = am Kern flacher
NOISE_EDGE = 3000                   # Rauschen: Der zeichnende Kanal wird über lange Kante / NOISE_EDGE Bildpunkte gemittelt
_XYZ = np.array([[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041]])


def sensor(raw, cam16: np.ndarray, srgb16: np.ndarray) -> "tuple[np.ndarray, np.ndarray] | None":
    """(Kamerafarben → lineares sRGB, Sättigung je Kanal) für eine Datei. cam16, srgb16: dieselbe Entwicklung in Kamerafarben
    (linear) und in sRGB. Die Matrix muss die Farben von LibRaw genau treffen, sonst None: dann bleibt es bei LibRaw."""
    try:
        wb = np.array(raw.camera_whitebalance, np.float64)
        if raw.num_colors != 3 or cam16.ndim != 3 or cam16.shape[2] != 3 or not (wb[:3] > 0).all():
            return None
        found = [np.array(raw.color_matrix, np.float64)[:3, :3]]
        m = np.array(raw.rgb_xyz_matrix, np.float64)[:3] @ _XYZ
        if abs(np.linalg.det(m)) > 1e-9:
            found.append(np.linalg.inv(m / m.sum(axis=1, keepdims=True)))
        found.append(np.eye(3))  # LibRaw kennt das Modell nicht und gibt Kamerafarben aus
    except Exception:
        return None
    sat = (wb[:3] / wb.max()).astype(np.float32)
    step = max(1, max(cam16.shape[:2]) // 600)
    c = cam16[::step, ::step].reshape(-1, 3).astype(np.float32) / np.float32(65535.0)
    want = _lut16_lin()[srgb16[::step, ::step].reshape(-1, 3)]
    ok = (c < 0.9 * sat.min()).all(axis=1) & (want > 0).all(axis=1) & (want < 1).all(axis=1)
    if ok.sum() < 500:
        return None
    err = [float(np.median(np.abs(c[ok] @ m.T.astype(np.float32) - want[ok]).max(axis=1))) for m in found]
    best = int(np.argmin(err))
    return (found[best].astype(np.float32), sat) if err[best] < 4 / 65535 else None


def _fill(f: np.ndarray) -> np.ndarray:
    """Lücken der Karte aus der Nachbarschaft füllen. f: Gewicht und gewichtete Summen von R, G, B je Feld.
    Rückgabe: Anteile von R, G, B (Summe 1) und das Vertrauen 0…1 je Feld.

    Felder mit genug hellen Bildpunkten behalten ihre eigene Farbe. Die übrigen (das Innere ausgebrannter Flächen) bekommen
    sie von der nächstgröberen Stufe, also vom Rand der Fläche her; je weiter der Weg, desto geringer das Vertrauen."""
    if AROUND_BLUR:
        f = cv2.GaussianBlur(f, (0, 0), AROUND_BLUR)
    levels = [f]
    while min(levels[-1].shape[:2]) > 1:
        g = levels[-1]
        levels.append(cv2.resize(g, ((g.shape[1] + 1) // 2, (g.shape[0] + 1) // 2), interpolation=cv2.INTER_AREA))
    out = None
    for g in levels[::-1]:
        weight = g[..., :1]
        own = np.clip(weight * np.float32(1.0 / AROUND_FULL), 0.0, 1.0)
        if out is None:
            colour = np.where(weight > 1e-9, g[..., 1:] / np.maximum(weight, np.float32(1e-9)), np.float32(1.0))
            trust = own
        else:
            up = cv2.resize(out, (g.shape[1], g.shape[0]), interpolation=cv2.INTER_LINEAR)
            rest = np.float32(AROUND_FULL) * (1.0 - own) + np.float32(1e-9)
            colour = (g[..., 1:] + rest * up[..., :3]) / (weight + rest)
            trust = own + (1.0 - own) * np.float32(AROUND_KEEP) * up[..., 3:]
        colour = colour / np.maximum(colour.sum(axis=2, keepdims=True), np.float32(1e-9))
        out = np.concatenate([colour, trust], axis=2).astype(np.float32)
    out[..., :3] = np.maximum(out[..., :3], np.float32(0.02))  # kein Verhältnis über 1 : 48
    return out


def around(cam16: np.ndarray, sat: np.ndarray) -> "np.ndarray | None":
    """Karte mit der Farbe der hellen, nicht ausgebrannten Umgebung (klein, H×W×4: Anteile R, G, B und Vertrauen).
    None, wenn nirgends ein Kanal ausgebrannt ist.

    Es zählen Bildpunkte, in denen alle Kanäle aufgezeichnet sind, und zwar umso mehr, je näher einer an seinem Ende liegt:
    Das ist die Farbe, mit der die Stelle ins Ausbrennen hineinläuft. Vorschau und volle Größe lesen dieselbe Karte, weil ihre
    Auflösung am Bild hängt und nicht an der Zahl der Bildpunkte."""
    h, w = cam16.shape[:2]
    limit = np.float32(CLIP_FROM * 65535.0) * sat
    step = max(1, round(max(h, w) / AROUND_SAMPLE))
    k = max(1, -(-max(h, w) // (step * AROUND_EDGE)))
    scale = (np.float32(1 / 65535.0) / sat).astype(np.float32)
    rows, burnt = [], False
    for y0 in range(0, h, step * k * 16):
        part = cam16[y0:y0 + step * k * 16:step, ::step]
        r, g, b = part[..., 0], part[..., 1], part[..., 2]
        ok = (r < limit[0]) & (g < limit[1]) & (b < limit[2])
        burnt = burnt or not ok.all()
        r, g, b = (v.astype(np.float32) * s for v, s in zip((r, g, b), scale))  # Anteil an der Sättigung des Kanals
        m = np.maximum(np.maximum(r, g), b)
        ok &= np.minimum(np.minimum(r, g), b) > 0.004  # im Dunkeln ist das Verhältnis nur Rauschen
        m *= m
        m *= m
        m *= ok
        planes = [m, m * r * sat[0], m * g * sat[1], m * b * sat[2]]
        ph, pw = -m.shape[0] % k, -m.shape[1] % k
        if ph or pw:
            planes = [np.pad(v, ((0, ph), (0, pw))) for v in planes]
        rows.append(np.stack([v.reshape(v.shape[0] // k, k, v.shape[1] // k, k).mean(axis=(1, 3)) for v in planes], axis=2))
    if not burnt and not (cam16.reshape(-1, 3).max(axis=0) >= limit).any():
        return None
    return _fill(np.concatenate(rows))


def _rows(small: np.ndarray, w: int, h: int, y0: int, y1: int) -> np.ndarray:
    """Zeilen y0…y1 einer kleinen Karte in voller Breite (bilinear)."""
    hs, ws = small.shape[:2]
    mx = np.broadcast_to(((np.arange(w, dtype=np.float32) + 0.5) * (ws / w) - 0.5)[None, :], (y1 - y0, w))
    my = np.broadcast_to(((np.arange(y0, y1, dtype=np.float32) + 0.5) * (hs / h) - 0.5)[:, None], (y1 - y0, w))
    return cv2.remap(small, np.ascontiguousarray(mx), np.ascontiguousarray(my), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


_LUMA_EVEN = np.full(3, 1 / 3, np.float32)


def recover(cam: np.ndarray, sat: np.ndarray, near: "np.ndarray | None" = None, luma: "np.ndarray | None" = None,
            calm: "np.ndarray | None" = None) -> np.ndarray:
    """Ausgebrannte Kanäle ergänzen (float32, Kamerafarben nach dem Weißabgleich); schreibt in cam.

    near: Farbe der hellen Umgebung je Bildpunkt (Zeilen aus around, H×W×4); ohne sie gilt die Umgebung als unbekannt.
    luma: Gewichte der Kanäle für die Helligkeit. calm: dieselben Zeilen ohne Rauschen (leicht gemittelt): Ein ergänzter
    Kanal entsteht aus dem zeichnenden, und dessen Rauschen stünde sonst vervielfacht in allen dreien.

    Drei Schritte je Stelle:
      1. Jeder ausgebrannte Kanal bekommt den Wert, der mit den zeichnenden Kanälen die Farbe der Umgebung ergibt, mindestens
         aber seinen eigenen. Ist die Umgebung unbekannt oder weit weg, den Wert der schwächsten Farbe (Grau), und Grün liegt
         nie unter Rot und Blau zugleich: So kippt nichts ins Violette.
      2. Wie weit die Stelle auf dem Weg vom ersten ausgebrannten Kanal bis zum letzten ist (weg, 0…1), sagen die Daten selbst:
         in Blendenstufen der Überschuss des ergänzten Kanals über sein Ende, gemessen an dem, was dem letzten Kanal noch fehlt.
      3. Mit diesem Weg läuft die Farbe zu Grau (in empfindungsnaher Skala, damit Orange nicht rosa wird) und die Helligkeit zu Weiß.
         Über Weiß kann das Bild nichts zeigen: Die ergänzte Helligkeit rollt deshalb weich aus (Steigung 1 am Rand der
         Zone, 0 am Kern), statt als weiße Platte zu enden."""
    on = np.float32(CLIP_FROM) * sat
    hit = (cam[..., 0] > on[0]) | (cam[..., 1] > on[1]) | (cam[..., 2] > on[2])
    if not hit.any():
        return cam
    luma = _LUMA_EVEN if luma is None else np.asarray(luma, np.float32)
    c = cam[hit]  # nur die betroffenen Stellen, meist wenige
    s = c if calm is None else calm[hit]
    u = _smooth(CLIP_FROM, CLIP_FULL, c / sat)
    ur, ug, ub = u.T
    r, g, b = c.T
    sr, sg, sb = s.T
    if near is None:
        qr = qg = qb = np.float32(1.0)
        trust = np.float32(0.0)
    else:
        qr, qg, qb, trust = near[hit].T
    tiny = np.float32(1e-3)
    top = np.maximum(np.maximum(r, g), b)

    def guess(u1, x1, u2, x2, blind):
        """Wert eines ausgebrannten Kanals aus den beiden anderen (u: wie weit ausgebrannt, x: Wert in der Farbe der Umgebung).

        Brennt auch einer der beiden aus, bleibt sein Wert stehen: Er ist dann nur noch eine untere Grenze und zählt umso
        weniger, je weiter der andere über ihn hinauswächst (LEAVE). Fiele er stattdessen aus der Rechnung, sobald er
        ausbrennt, spränge die Schätzung auf diesen wenigen Bildpunkten vom Mittel beider auf den anderen allein: Passt die
        Farbe der Umgebung nicht genau (zur Sonne hin wird der Himmel weißer), stünde dort ein heller Rand."""
        w1 = 1.0 - u1 * _smooth(1.0, LEAVE, x2 / np.maximum(x1, tiny))
        w2 = 1.0 - u2 * _smooth(1.0, LEAVE, x1 / np.maximum(x2, tiny))
        seen = (w1 * x1 + w2 * x2 + tiny * top) / (w1 + w2 + tiny)
        return np.maximum(seen, blind + trust * (seen - blind))
    # Rot und Blau ohne Wissen mindestens so hell wie der hellste andere Kanal, Grün dazwischen
    r2 = r + ur * np.maximum(guess(ug, sg * (qr / qg), ub, sb * (qr / qb), np.maximum(g, b)) - r, 0.0)
    b2 = b + ub * np.maximum(guess(ur, sr * (qb / qr), ug, sg * (qb / qg), np.maximum(g, r)) - b, 0.0)
    g2 = guess(ur, sr * (qg / qr), ub, sb * (qg / qb), (r2 + b2) * np.float32(0.5))
    g2 = g + ug * np.maximum(np.maximum(g2, np.minimum(r2, b2)) - g, 0.0)
    out = np.stack([r2, g2, b2], axis=1)
    # Weg vom ersten ausgebrannten Kanal (0) bis zum Kern (1)
    over = np.log(np.maximum((out / sat).max(axis=1), 1.0))
    last = np.minimum((s / sat).min(axis=1), 1.0)
    way = over / (over - np.log(np.maximum(last, np.float32(1e-4))) + np.float32(1e-6))
    end = u.max(axis=1) * _smooth(LAST_FROM, CLIP_FULL, last)   # kurz vor dem Kern spätestens, auch wo die Umgebung nichts sagt
    way = np.maximum(way, end)
    was = np.clip(c @ luma, np.float32(1e-4), 1.0)
    # Helligkeit: die ergänzte, höchstens aber von der aufgezeichneten (was) gleichmäßig in Blendenstufen zu Weiß, am Kern
    # ohne Knick. Sie wird vor dem Verblassen bestimmt: Grau ist heller als die Farbe, der Rand der Zone bekäme sonst einen Knick
    log_was = np.log(was)
    goal = np.minimum(np.maximum(out @ luma, was), np.exp(log_was * (1.0 - way) ** np.float32(ROLL)))
    goal = np.maximum(goal, np.exp(log_was * (1.0 - end) ** np.float32(ROLL)))
    # Farbe zu Grau, anfangs zügig und am Kern auslaufend. Gemischt wird in einer empfindungsnahen Skala (dritte Wurzel):
    # Linear mit Weiß gemischt würde Orange auf halbem Weg rosa, als reines Kanalverhältnis bliebe die Zone, die die Kamera
    # weiß zeigt, deutlich gelb.
    top = np.maximum(out.max(axis=1, keepdims=True), np.float32(1e-4))
    rel = np.cbrt(np.maximum(out / top, 0.0))
    out = top * (rel + (way * (2.0 - way))[:, None] * (1.0 - rel)) ** 3
    out *= (goal / np.maximum(out @ luma, np.float32(1e-4)))[:, None]
    cam[hit] = out
    return cam


def to_srgb16(cam16: np.ndarray, matrix: np.ndarray, sat: np.ndarray, stay: bool = False) -> np.ndarray:
    """Entwicklung in Kamerafarben (linear, 16 Bit) in place nach sRGB (16 Bit) mit ergänzten Lichtern.
    stay: in den Farben des Sensors bleiben (sRGB-Gamma, sonst unverändert); nach sRGB rechnet dann tonemap.Scene mit
    matrix, ohne dass kräftige helle Farben vorher in den Wertebereich von sRGB gedrückt werden."""
    m = np.ascontiguousarray(matrix, np.float32)
    h, w = cam16.shape[:2]
    sat = np.asarray(sat, np.float32)
    card = around(cam16, sat)
    luma = (_LUMA @ m).astype(np.float32)
    limit = np.float32(CLIP_FROM * 65535.0) * sat
    unit = np.float32(1 / 65535.0)
    sigma = max(h, w) / NOISE_EDGE
    pad = int(np.ceil(3 * sigma)) if sigma >= 0.3 else 0
    above = np.empty((0, w, 3), np.float32)
    for y0 in range(0, h, STRIP):
        y1 = min(h, y0 + STRIP)
        part = cam16[y0:y1]
        c = part.astype(np.float32) * unit
        # Die Zeilen darüber sind gleich überschrieben: für die Mittelung des nächsten Streifens aufheben
        keep = c[max(0, len(c) - pad):].copy()
        if card is not None and ((part[..., 0] > limit[0]) | (part[..., 1] > limit[1]) | (part[..., 2] > limit[2])).any():
            calm = None
            if pad:
                calm = np.concatenate([above, c, cam16[y1:y1 + pad].astype(np.float32) * unit])
                calm = cv2.GaussianBlur(calm, (0, 0), sigma, borderType=cv2.BORDER_REPLICATE)[len(above):len(above) + len(c)]
            c = recover(c, sat, _rows(card, w, h, y0, y1), luma, calm)
        above = keep
        c = to_gamut(c, luma) if stay else to_gamut(cv2.transform(c, m))
        cam16[y0:y1] = (_enc_lut(c) * np.float32(65535.0) + np.float32(0.5)).astype(np.uint16)
    return cam16
