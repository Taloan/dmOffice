"""Lichter mit teilweise ausgebrannten Kanälen (Fassung 2): aufgezeichnete Farben bleiben, erfunden wird keine."""
import sys
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from engine import highlights as hl, rawio, tonemap as tm  # noqa: E402
from synth_raw import NEUTRAL, camera_picture, dng  # noqa: E402

SAT = np.array([1.0, 0.5, 0.83], np.float32)


def recorded(color, exposure):
    """Was der Sensor von einer Farbe bei steigender Belichtung aufzeichnet (nach dem Weißabgleich)."""
    return np.minimum(np.array(color, np.float32) * np.asarray(exposure, np.float32)[:, None], SAT)[None]


def test_recorded_stays():
    rng = np.random.default_rng(1)
    x = (rng.random((40, 50, 3)) * 0.89 * SAT).astype(np.float32)
    assert np.array_equal(hl.recover(x.copy(), SAT), x)


def test_no_foreign_colour():
    e = np.geomspace(0.2, 20, 400)
    for color in ((0.35, 0.5, 0.8), (1.0, 0.6, 0.3), (0.5, 0.5, 0.5)):
        out = hl.recover(recorded(color, e), SAT)[0]
        assert np.allclose(out[-1], out[-1, 0]), "ganz ausgebrannt ist weiß"
        assert (np.diff(out.sum(axis=1)) >= -1e-4).all(), "mehr Licht wird nie dunkler"
        # die Reihenfolge der Kanäle kehrt sich nirgends um: Blau wird nicht rötlich, Orange nicht bläulich
        for a, b in ((0, 1), (1, 2), (0, 2)):
            if color[a] < color[b]:
                assert (out[:, a] <= out[:, b] + 1e-4).all(), (color, a, b)
            if color[a] > color[b]:
                assert (out[:, a] >= out[:, b] - 1e-4).all(), (color, a, b)


def test_warm_wood_by_a_lamp():
    """Rot reicht über das Ende des Grünkanals hinaus, ist aber aufgezeichnet: Die Farbe bleibt warm, ohne Rand."""
    h, w = 400, 900
    wood = np.array([1.0, 0.62, 0.25])
    level = np.linspace(0.05, 1.45, w)[None, :, None]
    light = np.broadcast_to(wood * level, (h, w, 3)).copy()
    light[:60] = np.linspace(0.02, 1.5, w)[None, :, None]  # daneben eine graue Fläche
    data = dng(light, camera_picture(light))
    _, scene = rawio.decode(data, half=True, scene=True, camera="full")
    lin = cv2.blur(scene.lin_rows(), (9, 9))[120]
    share = lin[:, 2] / lin[:, 0]                          # Blau zu Rot: im Holz überall gleich
    x = np.linspace(0, 1, len(share))
    part = share[(x > 0.3) & (x < 0.95)]
    assert part.max() - part.min() < 0.03, (part.min(), part.max())


def test_bright_colours_keep_detail():
    """Helle, kräftige Farben laufen nach der Wiedergabekurve nicht zu einer einzigen Farbe zusammen."""
    x = np.linspace(0.45, 0.7, 300, dtype=np.float32)
    enc = tm._enc(np.stack([x * 0.05, x * 0.55, x * 0.8], 1))[None]
    base16 = np.repeat((enc * 65535).astype(np.uint16), 4, 0)
    curve = np.minimum(np.linspace(0, 1, 4096, dtype=np.float32) * 1.7, 1.0)
    img = tm.Scene(base16, curve).image().astype(np.float32)
    y = img[0] @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    assert y[-1] - y[0] > 25, (y[0], y[-1])


def test_no_plate_around_a_warm_light():
    """Warmer Schein, in dem Rot und Grün zugleich ausbrennen und Blau noch lange zeichnet (Lampe, Kerze): Am Rand der
    Zone springt nichts, und körniges Rauschen franst ihn nicht aus. Blieben die ausgebrannten Kanäle stehen und rückte nur
    Grün zur Mitte von Rot und Blau, begänne dort eine blasse Platte mit hartem Rand."""
    h, w = 160, 200
    level = np.geomspace(0.3, 9.0, w).astype(np.float32)
    lum = np.array([0.2126, 0.7152, 0.0722], np.float32)
    for colour in ((1.0, 0.5, 0.22), (1.0, 0.5, 0.15), (1.0, 0.47, 0.2)):
        light = level[None, :, None] * np.array(colour, np.float32) * np.ones((h, 1, 1), np.float32)
        light = light * (1 + np.random.default_rng(3).normal(0, 0.01, light.shape).astype(np.float32))
        cam16 = (np.clip(np.minimum(light, SAT), 0, 1) * 65535 + 0.5).astype(np.uint16)
        lin = tm._lut16_lin()[hl.to_srgb16(cam16, np.eye(3, dtype=np.float32), SAT)]
        y = lin @ lum
        mean, rough = y.mean(axis=0), y.std(axis=0) / y.mean(axis=0)
        edge = int(np.searchsorted(level, 1.0))                   # hier brennen Rot und Grün aus
        rise = np.diff(mean) / mean[1:]
        assert rise.min() >= 0, (colour, "zur Mitte hin dunkler", rise.min())
        assert rise[edge - 6:edge + 8].max() < 1.7 * rise[edge - 30:edge - 8].max(), (colour, "Stufe am Rand", rise[edge - 6:edge + 8].max())
        assert rough[edge - 4:edge + 6].max() < 1.6 * rough[edge - 30:edge - 8].mean(), (colour, "Rand ausgefranst", rough[edge - 4:edge + 6].max())
        row = lin.mean(axis=0)
        assert np.allclose(row[-3], 1.0, atol=0.01), (colour, "Kern nicht weiß", row[-3])
        assert (row[:, 2] <= row[:, 1] + 0.004).all() and (row[:, 1] <= row[:, 0] + 0.004).all(), (colour, "Gegenfarbe")


def test_pale_bright_colours_keep_their_colour():
    """Fast weißer, warmer Himmel, im RAW nicht ausgebrannt: Stößt der hellste Kanal in der Wiedergabe gerade an Weiß, bleibt
    die Farbe so kräftig wie beim bloßen Abschneiden, und der Verlauf der Szene bleibt sichtbar. Kräftige Farben werden
    dort weiterhin blasser (test_bright_colours_keep_detail), und der Übergang hat keine Stufe."""
    n = 400
    s = np.linspace(0.80, 1.12, n, dtype=np.float32)
    f = (np.array([0.50, 0.45, 0.36], np.float32) * s[:, None])[None].repeat(4, 0)
    base16 = (f * 65535 + 0.5).astype(np.uint16)
    grid = np.linspace(0, 1, 4096, dtype=np.float32)
    curve = (1.0 - (1.0 - grid) ** 4.2).astype(np.float32)        # hebt Mitten kräftig, flach vor Weiß
    scene = tm.Scene(base16, curve)
    out = scene.image().astype(np.float32)[0] / 255.0
    fl = base16[0].astype(np.float32) / 65535.0
    y = fl @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    gain = curve[np.clip((y * 4095).astype(int), 0, 4095)] / y
    plain = np.clip(fl * gain[:, None], 0.0, 1.0)
    over = fl.max(axis=1) * gain > 1.01
    assert over.sum() > 30, over.sum()
    strength = lambda v: 1.0 - v.min(axis=1) / v.max(axis=1)
    assert (strength(out)[over] > 0.8 * strength(plain)[over]).all(), (strength(out)[over] / strength(plain)[over]).min()
    assert np.abs(np.diff(out, axis=0)).max() * 255 < 2.5, np.abs(np.diff(out, axis=0)).max() * 255


def lamp(h=600, w=900):
    """Warme Lichtquelle vor dunklerem warmem Grund: in der Mitte brennen alle Kanäle aus, nach außen einer nach dem anderen."""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    r = np.hypot(xx - w / 2, yy - h / 2)
    level = 0.04 + 20.0 * np.exp(-r / 60.0)
    light = level[..., None] * np.array([1.0, 0.66, 0.30], np.float32)
    return light, r


def test_burnt_light_source_darkened():
    """Abgedunkelt bleibt der ausgebrannte Kern neutral und das Hellste, der Übergang nach außen ist weich und bekommt
    nirgends die Gegenfarbe der warmen Umgebung."""
    from engine import jpegio
    from engine.schema import sanitize
    from PIL import Image
    import io
    light, r = lamp()
    data = dng(light, camera_picture(light))

    def shown(**g):
        out, _ = jpegio.develop_jpeg(data, sanitize({"process": 2, "global": g}), max_edge=450, quality=100)
        return np.asarray(Image.open(io.BytesIO(out)).convert("RGB")).astype(np.float32)
    plain = shown()
    mid = plain.shape[0] // 2
    core = plain[mid - 3:mid + 4].min(axis=(0, 2)) >= 254            # Spalten, in denen das Grundbild weiß ist
    assert core.sum() > 20, core.sum()
    for g in ({"exposure_ev": -1}, {"exposure_ev": -2}, {"exposure_ev": -0.4}, {"highlights": -100},
              {"exposure_ev": -1, "highlights": -60}):
        row = cv2.blur(shown(**g), (5, 5))[mid]                      # Schnitt durch die Mitte
        y = row @ np.array([0.2126, 0.7152, 0.0722], np.float32)
        inner = row[core]
        assert (inner.max(1) - inner.min(1)).max() <= 3, (g, "Kern farbig", (inner.max(1) - inner.min(1)).max())
        # warm oder neutral, nie kühl: Blau und Grün übersteigen Rot nirgends
        assert (row[:, 2] - row[:, 0]).max() <= 2.5 and (row[:, 1] - row[:, 0]).max() <= 2.5, (g, "Gegenfarbe", (row[:, 2] - row[:, 0]).max())
        half = len(y) // 2
        for side in (y[half:], y[half::-1]):
            assert np.diff(side).max() <= 0.6, (g, "außen heller als innen", np.diff(side).max())
            # keine Stufe: Im Grundbild ändert sich die Helligkeit je Bildpunkt um höchstens 5 Stufen
            assert -np.diff(side).min() <= 7.0, (g, "Stufe", -np.diff(side).min())


def test_no_ring_around_a_candle():
    """Kerzenschein in dunkler Umgebung: Das Grundbild zeigt das kräftige Orange um die Flamme hell und gelb. Abgedunkelt wird
    es wieder orange und bleibt nicht als gelb-olive Zone stehen, die den Schein nahe der Flamme zum orangen Ring macht:
    Von innen nach außen wird die Farbe nirgends wieder deutlich gelber."""
    from engine import jpegio
    from engine.schema import sanitize
    from PIL import Image
    import io
    yy, xx = np.mgrid[0:600, 0:900].astype(np.float32)
    level = 0.03 + 12.0 * np.exp(-np.hypot(xx - 450, yy - 300) / 70.0)
    light = level[..., None] * np.array([1.0, 0.42, 0.12], np.float32)
    data = dng(light, camera_picture(light * 4.0))             # die Kamera hat die dunkle Szene kräftig aufgehellt
    for ev in (-1.5, -2.0):
        out, _ = jpegio.develop_jpeg(data, sanitize({"process": 2, "global": {"exposure_ev": ev}}), max_edge=450, quality=100)
        img = cv2.blur(np.asarray(Image.open(io.BytesIO(out)).convert("RGB")).astype(np.float32), (5, 5))
        row = img[img.shape[0] // 2, img.shape[1] // 2:]       # von der Flamme nach außen
        row = row[row[:, 0] > 60]
        yellow = row[:, 1] / row[:, 0]                         # Grün zu Rot: 1 = Gelb oder Weiß, kleiner = Orange
        back = (np.maximum.accumulate(yellow[::-1])[::-1] - yellow).max()
        assert back < 0.17, (ev, back)


def test_no_band_next_to_a_burnt_channel():
    """Glatter Verlauf mit ausgebranntem Rot (Abendhimmel neben der Sonne): Seine Wiedergabe bleibt glatt, auch wo Rot gerade
    an Weiß stößt. Dort sprang die Farbe sonst von kräftig auf blass."""
    n = 600
    x = np.linspace(0.0, 1.0, n, dtype=np.float32)
    lin = np.stack([np.ones_like(x), np.full_like(x, 0.80), np.full_like(x, 0.62)], 1)[None].repeat(4, 0)
    base16 = (tm._enc(lin) * 65535 + 0.5).astype(np.uint16)
    grid = np.linspace(0, 1, 4096, dtype=np.float32)
    curve = tm._enc(1.0 - np.exp(-5.0 * tm._dec(grid))) / float(tm._enc(np.array([1.0 - np.exp(-5.0)], np.float32))[0])
    scene = tm.Scene(base16, np.clip(curve, 0, 1).astype(np.float32))
    f = tm._enc(lin)
    y = tm._luma(f)
    out = scene._render(f.copy(), y, y * (0.85 + 0.3 * x)[None])[0] * 255.0   # Zielhelligkeit steigt gleichmäßig an
    step = np.abs(np.diff(out, axis=0)).max()
    assert step < 1.5, step
    # dasselbe über den Belichtungsregler
    from engine import develop
    for ev in (-0.5, -1.0, -2.0):
        ex = develop._Exposure(ev, develop._exposure_lut(ev))
        ramp = np.stack([np.ones_like(x), 0.62 + 0.37 * x, 0.40 + 0.58 * x], 1)[None].repeat(4, 0)
        sc = tm.Scene((tm._enc(ramp) * 65535 + 0.5).astype(np.uint16), scene.curve)
        out = sc.display(sc.lin_rows(), exposure=ex)[0] * 255.0
        step = np.abs(np.diff(out, axis=0)).max()
        assert step < 1.5, (ev, step)


def test_first_step_of_exposure():
    """Der erste Schritt am Belichtungsregler ändert auch neben einer ausgebrannten Lichtquelle nichts sprunghaft."""
    light, _ = lamp(300, 450)
    data = dng(light, camera_picture(light))
    arr, scene = rawio.decode(data, half=True, scene=True, camera="full")
    from engine.develop import apply_corrections
    from engine.schema import sanitize
    step = apply_corrections(arr.copy(), sanitize({"process": 2, "global": {"exposure_ev": -0.05}}), scene=scene)
    assert np.abs(step.astype(int) - arr.astype(int)).max() <= 6, np.abs(step.astype(int) - arr.astype(int)).max()


MIX = np.array([[1.70, -0.55, -0.15], [-0.20, 1.55, -0.35], [0.02, -0.50, 1.48]])   # Sensorfarben → sRGB, wie bei Kameras üblich


def test_strong_colour_below_saturation_darkened():
    """Kerzenschein, dessen Rot in sRGB über Weiß hinausreicht, lange bevor ein Kanal des Sensors gesättigt ist: Abgedunkelt
    bleibt er bis an die Sättigung so kräftig wie weiter außen. Wurden die Szenendaten schon beim Einlesen in sRGB gepresst,
    wurde die Farbe von dort an blasser, und um die Flamme stand abgedunkelt eine blasse Platte mit Rand."""
    from engine import jpegio
    from engine.schema import sanitize
    from PIL import Image
    import io
    h, w = 300, 900
    glow = np.array([1.0, 0.20, 0.02])
    sensor = glow @ np.linalg.inv(MIX).T                      # was der Sensor davon sieht: alle Kanäle positiv, Rot am größten
    assert sensor.min() > 0 and sensor.argmax() == 0, sensor
    level = np.linspace(0.05, 1.0, w) / (sensor * NEUTRAL).max()   # rechts: der erste Kanal des Sensors gerade gesättigt
    light = np.broadcast_to(level[None, :, None] * glow, (h, w, 3)).copy()
    assert light.max() > 2.5                                   # sRGB-Rot reicht weit über Weiß, ohne dass der Sensor ausbrennt
    data = dng(light, camera_picture(light * 2.0), mix=MIX)
    for ev in (-1.0, -2.0):
        out, _ = jpegio.develop_jpeg(data, sanitize({"process": 2, "global": {"exposure_ev": ev}}), max_edge=450, quality=100)
        row = cv2.blur(np.asarray(Image.open(io.BytesIO(out)).convert("RGB")).astype(np.float32), (5, 5))[75]
        n = len(row)
        strength = 1.0 - row[:, 2] / np.maximum(row[:, 0], 1.0)   # 1 = kräftig, 0 = Grau
        y = row @ np.array([0.2126, 0.7152, 0.0722], np.float32)
        part = slice(int(n * 0.3), int(n * 0.93))                 # 30 … 93 % der Sättigung: nichts ist ausgebrannt
        # heller wird die Farbe auch blasser (bei −1 schon nahe Weiß), aber allmählich; in sRGB gepresst: 0,34 und 0,50
        assert strength[part].min() > (0.62, 0.84)[ev < -1.5], (ev, "blass vor der Sättigung", strength[part].min())
        assert np.diff(y[part]).min() > -0.5, (ev, "zur Flamme hin dunkler", np.diff(y[part]).min())


def test_no_edge_where_the_second_channel_burns():
    """Himmel an der Sonne: Zur Sonne hin wird er weißer als die Umgebung, aus deren Farbe ausgebrannte Kanäle geschätzt
    werden. Wo nach Grün auch Rot ausbrennt, springt die Schätzung nicht von einem Wert auf den anderen: Dort stand sonst
    ein heller Rand um eine weiße Scheibe (Abfall der Helligkeit nach außen am Rand 1,8-mal so steil wie daneben)."""
    h, w = 480, 720
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    r = np.hypot(xx - w / 2, yy - h / 2)
    for scale, whiter in ((90.0, 6.0), (60.0, 4.0)):
        level = 0.25 + 8.0 * np.exp(-r / scale)
        pale = np.clip((level - 0.5) / whiter, 0.0, 1.0)[..., None]                  # zur Sonne hin weißer
        light = level[..., None] * (np.array([1.0, 0.62, 0.36], np.float32) * (1 - pale) + np.array([1.0, 0.85, 0.72], np.float32) * pale)
        _, scene = rawio.decode(dng(light, camera_picture(light)), half=True, scene=True, camera="full")
        lin = scene.lin_rows()
        hh, ww = lin.shape[:2]
        y = cv2.blur(lin @ np.array([0.2126, 0.7152, 0.0722], np.float32), (3, 3))[hh // 2, ww // 2:]
        seen = cv2.resize(light * NEUTRAL, (ww, hh), interpolation=cv2.INTER_AREA)[hh // 2, ww // 2:]   # was der Sensor sieht
        second = int(np.argmax(seen[:, 0] < 0.999))            # von der Sonne nach außen: bis hier ist auch Rot ausgebrannt
        first = int(np.argmax(seen[:, 1] < 0.999))             # … und bis hier Grün
        assert 10 < second < first - 8, (second, first)
        fall = -np.diff(y) / y[1:]                             # Abfall nach außen je Bildpunkt
        assert fall.min() > -0.002, (scale, "nach außen heller", fall.min())
        near, usual = fall[second - 4:second + 5].max(), np.median(fall[second + 6:first - 2])
        assert near < 1.4 * usual, (scale, "Rand, wo Rot ausbrennt", near, usual)


def test_no_bright_ring_when_darkened():
    """Kerzenschein, zur Flamme hin erst heller bis zur Sättigung, dann blasser bis Weiß: Um zwei Blendenstufen abgedunkelt
    wird er zur Flamme hin nirgends dunkler. Zog die Kurve je Kanal die kräftige Farbe weiter zur Helligkeit des
    Grundbilds, lag sie über ihrem Ziel: ein heller oranger Ring vor einer dunkleren Zone (5 Stufen von 255)."""
    from engine import develop
    t = np.linspace(0.0, 1.0, 400, dtype=np.float32)[:, None]
    glow = np.array([1.0, 0.33, 0.04], np.float32) @ np.linalg.inv(MIX).T.astype(np.float32)   # Sensorfarben des Scheins
    glow /= glow.max()
    pale = np.clip((t - 0.5) * 2, 0, 1)
    sensor = np.where(t < 0.5, glow * (0.4 + 1.2 * t), glow * (1 - pale) + pale)
    grid = np.linspace(0, 1, 4096, dtype=np.float32)
    curve = (1.0 - (1.0 - grid) ** 4.0).astype(np.float32)                     # dunkle Szene, kräftig aufgehellt
    sc = tm.Scene((tm._enc(sensor[None].repeat(4, 0)) * 65535 + 0.5).astype(np.uint16), curve, matrix=MIX.astype(np.float32))
    assert sc.lin_rows().max() > 1.3                                           # sRGB-Rot reicht über Weiß
    ex = develop._Exposure(-2.0, develop._exposure_lut(-2.0))
    y = (sc.display(sc.lin_rows(), exposure=ex)[0] * 255.0) @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    back = float((np.maximum.accumulate(y) - y).max())
    assert back < 1.0, ("zur Flamme hin dunkler", back)


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
