"""Fassung 2 mit Szenendaten: keine Ränder in glatten Verläufen, Objektivkorrektur und Retusche behalten die RAW-Daten,
kleine Bilder, Schärfe der verkleinerten Vorschau."""
import sys
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from engine import dehaze as dz, rawio, tonemap as tm  # noqa: E402
from engine.develop import apply_corrections  # noqa: E402
from engine.schema import sanitize  # noqa: E402

ZERO = dict(exposure_ev=0, contrast=0, highlights=0, shadows=0, whites=0, blacks=0, temperature_shift=0, tint_shift=0,
            vibrance=0, saturation=0, clarity=0, dehaze=0, sharpen=0)


def corr(extra=None, **g):
    return sanitize({"process": 2, "global": dict(ZERO, **g), **(extra or {})})


def light(im):
    return cv2.cvtColor(im.astype(np.float32) / 255.0, cv2.COLOR_RGB2Lab)[..., 0]


def jump(im, k=20):
    """Größter Helligkeitsunterschied (L) über k Zeilen im Himmel."""
    l = cv2.GaussianBlur(light(im), (0, 0), 2)[:380]
    return float(np.abs(l[k:] - l[:-k]).max())


def gap_scene(h=600, w=900):
    """Glatter Himmel, dessen dunkler Rand knapp über einer Steilstelle der Kamerakurve liegt (dort hat das Bild keine Pixel)."""
    sky = np.linspace(0.90, 0.66, 400, dtype=np.float32)[:, None] * np.ones((1, w), np.float32)
    land = np.random.default_rng(2).uniform(0.10, 0.25, (h - 400, w)).astype(np.float32)
    base16 = (np.repeat(np.vstack([sky, land])[..., None], 3, 2) * 65535).astype(np.uint16)
    curve = np.interp(np.linspace(0, 1, 4096), [0, .25, .61, .64, .9, 1], [0, .35, .45, .75, .97, 1]).astype(np.float32)
    return tm.Scene(base16, curve), rawio._apply_lut(base16, curve)


def test_smooth_sky():
    scene, img = gap_scene()
    assert np.array_equal(apply_corrections(img.copy(), corr(), scene=scene), img)
    for g in (dict(highlights=-60), dict(highlights=-100), dict(highlights=-60, shadows=46, exposure_ev=0.3)):
        got = jump(apply_corrections(img.copy(), corr(**g), scene=scene))
        assert got < 2.5 * jump(img), f"{g}: Sprung {got:.1f} statt {jump(img):.1f}"


def test_curve_keeps_ends():
    for c in (np.linspace(0, 1, 4096), np.linspace(0, 1, 4096) ** 0.5):
        s = tm._smooth_curve(c.astype(np.float32))
        assert (np.diff(s) >= 0).all() and abs(float(s[-1] - s[0]) - 1.0) < 0.05


def test_lens_keeps_scene():
    scene, img = gap_scene()
    # so schwach, dass man sie nicht sieht: das Bild darf sich dadurch nicht anders entwickeln
    lens = {"lens": {"profile": None, "manual": {"distortion": 1, "vignetting": 0, "midpoint": 50}}}
    g = dict(highlights=-80)
    a = apply_corrections(img.copy(), corr(**g), scene=scene)
    b = apply_corrections(img.copy(), corr(lens, **g), scene=scene)
    c = apply_corrections(img.copy(), corr(**g))
    assert not np.array_equal(a, b), "Korrektur greift"
    d = lambda x: float(np.abs(light(x)[:380] - light(a)[:380]).mean())
    assert d(c) > 1.0, "Szenendaten machen hier einen Unterschied"
    assert d(b) < 0.3, d(b)


def test_retouch_follows():
    from engine import retouch
    scene, img = gap_scene()
    before = img[50:90, 50:90].copy()
    after = np.clip(before.astype(np.int16) - 20, 0, 255).astype(np.uint8)
    after[:20] = before[:20]
    part = scene.base16[50:90, 50:90].copy()
    keep = part.copy()
    retouch._follow(part, before, after)
    assert np.array_equal(part[:20], keep[:20]) and (part[20:] < keep[20:]).all()


def test_shared_scene_untouched():
    """Szenendaten aus dem Zwischenspeicher gehören allen: keine Korrektur schreibt hinein."""
    scene, img = gap_scene()
    keep = scene.base16.copy()
    apply_corrections(img.copy(), corr({"retouch": {"smooth": 60}, "lens": {"profile": None, "manual": {"vignetting": 40}}}, highlights=-60),
                      scene=scene)
    assert np.array_equal(scene.base16, keep)


def test_small_images():
    rng = np.random.default_rng(1)
    for h, w in ((1, 1), (2, 3), (3, 5), (1, 40)):
        img = rng.integers(0, 256, (h, w, 3), dtype=np.uint8)
        for v in (60, -60):
            assert apply_corrections(img.copy(), corr(dehaze=v)).shape == img.shape


def test_preview_sharpness():
    """Der erste Reglerschritt darf eine verkleinerte RAW-Vorschau nicht weicher machen."""
    rng = np.random.default_rng(4)
    x = np.clip(0.45 + 0.12 * cv2.GaussianBlur(rng.normal(0, 1, (900, 1200)).astype(np.float32), (0, 0), 0.8), 0, 1)
    base16 = (np.repeat(x[..., None], 3, 2) * 65535).astype(np.uint16)
    scene = tm.Scene(base16, np.linspace(0, 1, 4096, dtype=np.float32))
    from PIL import Image
    im = Image.fromarray(rawio._apply_lut(base16, scene.curve))
    im.thumbnail((400, 400), Image.LANCZOS)
    small = np.array(im)
    out = apply_corrections(small.copy(), corr(highlights=-2), scene=scene)
    fine = lambda a: float(np.abs(cv2.Laplacian(light(a), cv2.CV_32F)).mean())
    assert fine(out) > 0.97 * fine(small), (fine(out), fine(small))


def test_dehaze_leaves_sky():
    """Klarer Himmel: kein Loch, kein Korn, kein Farbstich; stärker verschleiert als vorher ist mit −50 nichts Undurchsichtiges."""
    h, w = 400, 600
    y = np.linspace(0, 1, h, dtype=np.float32)[:, None, None]
    lin = np.array([0.35, 0.50, 0.75], np.float32) * (1 - y) + np.array([0.80, 0.82, 0.85], np.float32) * y
    lin = np.broadcast_to(lin, (h, w, 3)) * (1 + np.random.default_rng(5).normal(0, 0.01, (h, w, 1)).astype(np.float32))
    lin[300:] = np.array([0.05, 0.09, 0.03], np.float32)
    img = (tm._enc(lin) * 255 + 0.5).astype(np.uint8)
    lab = lambda a: cv2.cvtColor(a.astype(np.float32) / 255, cv2.COLOR_RGB2Lab)
    base = lab(img)
    grain = lambda a: float((a[:240, :, 0] - cv2.GaussianBlur(a[:240, :, 0], (0, 0), 2)).std())
    for v, most in ((30, 6.0), (60, 11.0), (-50, 8.0)):
        out = lab(apply_corrections(img.copy(), corr(dehaze=v)))
        de = np.sqrt(((out - base) ** 2).sum(axis=2))
        assert de.mean() < most, (v, de.mean())
        assert grain(out) < 2.0 * grain(base), (v, grain(out), grain(base))
        # am Horizont ist der Himmel selbst Luftlicht: fast grau bleibt fast grau
        c = np.hypot(out[250:290, :, 1], out[250:290, :, 2]).mean() - np.hypot(base[250:290, :, 1], base[250:290, :, 2]).mean()
        assert c < 3.0, (v, c)


def sky_with_mast(horizon, zenith, h=800, w=1200):
    """Glatter Himmel (sRGB 0…255, unten horizon, oben zenith) mit dunklem Boden und einem schmalen dunklen Mast."""
    y = np.linspace(0, 1, h)[:, None, None]
    im = np.broadcast_to(np.array(horizon) * y + np.array(zenith) * (1 - y), (h, w, 3)).copy()
    im[h * 85 // 100:] = (70, 80, 45)
    im[h * 15 // 100:h * 85 // 100, w // 2 - 8:w // 2 + 8] = 30
    return np.clip(im + np.random.default_rng(4).random(im.shape), 0, 255).astype(np.uint8)


SKIES = {"blau": ((205, 220, 235), (70, 115, 185)), "grau": ((225, 225, 225), (150, 150, 150)),
         "abend": ((250, 200, 150), (60, 70, 120)), "fast weiß": ((250, 250, 250), (225, 232, 240))}


def test_dehaze_no_halo():
    """Neben einem dunklen Mast wird der Himmel genauso dunkel wie weit davon weg."""
    for name, ends in SKIES.items():
        img = sky_with_mast(*ends)
        for v in (30, 60):
            d = light(apply_corrections(img.copy(), corr(dehaze=v))) - light(img)
            gap = [d[y:y + 40, 612:624].mean() - d[y:y + 40, 950:1050].mean() for y in range(120, 640, 40)]
            assert max(map(abs, gap)) < 0.6, (name, v, max(gap, key=abs))


def test_dehaze_smooth_sky():
    """Ein glatter Himmel bekommt mehr Kontrast, aber kein Band, und seine Helligkeit läuft nirgends rückwärts."""
    for name, ends in SKIES.items():
        img = sky_with_mast(*ends)
        prof = lambda a: cv2.GaussianBlur(light(a)[:670, 80:360].mean(axis=1)[:, None], (1, 13), 3)[8:-8, 0]
        old, new = prof(img), prof(apply_corrections(img.copy(), corr(dehaze=60)))
        step = lambda p: float(np.abs(p[16:] - p[:-16]).max())
        assert step(new) < 2.35 * step(old), (name, step(new), step(old))
        dn, do = np.diff(new), np.diff(old)
        back = float(np.abs(dn[dn * do < 0]).sum())
        assert back < 0.5, (name, back)


def test_dehaze_reaches_far_hills():
    """Der sanfte Himmel darf nicht auf Kosten der Wirkung gehen: blasse Hügel in der Ferne gewinnen deutlich Kontrast."""
    img = sky_with_mast(*SKIES["blau"])
    rng = np.random.default_rng(6)
    tex = cv2.GaussianBlur(rng.normal(0, 1, (120, 1200)).astype(np.float32), (0, 0), 4)
    img[560:680] = np.clip(np.array([150, 168, 180]) + (tex / tex.std() * 4)[..., None], 0, 255).astype(np.uint8)
    spread = lambda a: float(light(a)[580:660, 100:500].std())
    assert spread(apply_corrections(img.copy(), corr(dehaze=60))) > 1.5 * spread(img)


def test_camera_colours_once():
    """Nach Verkleinern oder Entzerren zählt die Helligkeit des Grundbilds. Die Kamerafarben stecken dort schon drin."""
    rng = np.random.default_rng(5)
    base16 = (cv2.resize(rng.random((9, 12, 3)).astype(np.float32), (360, 270), interpolation=cv2.INTER_CUBIC).clip(0.05, 0.9)
              * 65535).astype(np.uint16)
    curve = np.linspace(0, 1, 4096, dtype=np.float32) ** 0.8
    grid = np.full((17, 17, 17, 3), 0.06, np.float32)  # hellt auf
    img = tm.Scene(base16, curve, grid).image()
    scene = tm.Scene(base16, curve, grid).with_data(base16)
    shown = scene.display(scene.lin_rows(), img=img) * 255.0
    diff = np.abs(shown - img.astype(np.float32))[(img < 250).all(axis=2)]
    assert np.percentile(diff, 99) < 2.0, float(np.percentile(diff, 99))


def yellow_scene():
    """Leuchtend gelbe und türkise Flächen, heller als darstellbar, dazu ein Farbgitter der Kamera."""
    rng = np.random.default_rng(8)
    tiles = np.array([[0.80, 0.72, 0.05], [0.10, 0.62, 0.70], [0.70, 0.40, 0.08], [0.3, 0.3, 0.3]], np.float32)[rng.integers(0, 4, (9, 12))]
    lin = cv2.resize(tiles, (1200, 900), interpolation=cv2.INTER_NEAREST) * (1 + rng.normal(0, 0.03, (900, 1200, 1)).astype(np.float32))
    base16 = (tm._enc(lin) * 65535 + 0.5).astype(np.uint16)
    curve = (1 - (1 - np.linspace(0, 1, 4096, dtype=np.float32)) ** 2.2)
    grid = np.zeros((17, 17, 17, 3), np.float32)
    grid[10:, :, :, 1] = -0.05
    grid[:, :, 8:, 0] = 0.04
    return tm.Scene(base16, curve, grid)


def test_first_step_keeps_bright_colours():
    """Der erste Schritt eines Reglers ändert helle, kräftige Farben nicht - auch nicht in Verkleinerung oder nach Retusche."""
    from PIL import Image
    scene = yellow_scene()
    full = scene.image()
    im = Image.fromarray(full)
    im.thumbnail((400, 400), Image.LANCZOS)
    touched = full.copy()
    touched[200:400, 300:700] = np.clip(touched[200:400, 300:700].astype(int) - 6, 0, 255)
    data = scene.base16.copy()
    data[200:400, 300:700] = (data[200:400, 300:700] * 0.976).astype(np.uint16)
    for name, img, sc in (("Vorschau", np.array(im), scene), ("Retusche", touched, scene.with_data(data))):
        for g in (dict(highlights=-1), dict(shadows=1), dict(temperature_shift=1), dict(dehaze=1)):
            out = apply_corrections(img.copy(), corr(**g), scene=sc)
            d = np.abs(cv2.blur(out, (9, 9)).astype(int) - cv2.blur(img, (9, 9)).astype(int)).max()
            assert d <= 4, (name, g, d)


def test_lens_keeps_highlights():
    """Aufgehellte Ecken laufen wie jede helle Stelle weich aus. Der erste bewegte Regler bringt dort nichts Neues hervor."""
    h, w = 600, 900
    ramp = np.linspace(0.70, 0.88, w, dtype=np.float32)[None, :, None] * np.array([1.0, 0.97, 0.90], np.float32)
    base16 = (np.broadcast_to(ramp, (h, w, 3)) * 65535).astype(np.uint16)
    curve = np.interp(np.linspace(0, 1, 4096), [0, .5, .8, 1], [0, .80, .96, 1]).astype(np.float32)
    for name, lens in (("Handregler", {"profile": None, "manual": {"distortion": 0, "vignetting": 30, "midpoint": 50}}),
                       ("Profil", {"profile": {"vignetting": [{"focal": 24, "aperture": 4, "a": [-0.3, 0.05, 0]}]}, "focal": 24, "aperture": 4})):
        scene = tm.Scene(base16.copy(), curve)
        img = scene.image()
        plain = apply_corrections(img.copy(), corr({"lens": lens}), scene=scene)
        moved = apply_corrections(img.copy(), corr({"lens": lens}, shadows=1), scene=scene)
        assert not np.array_equal(plain, img), name
        d = np.abs(plain.astype(int) - moved.astype(int))
        assert d.max() <= 2, (name, d.max())
        assert (plain == 255).all(axis=2).mean() < 0.02, (name, "Ecken ausgebrannt")


LENSES = {"Handregler": {"profile": None, "manual": {"distortion": 20, "vignetting": 20}},
          "Profil": {"profile": {"tca": [{"focal": 50, "red": [1.004, 0, 0], "blue": [0.998, 0, 0]}],
                                 "vignetting": [{"focal": 50, "aperture": 2.8, "a": [-0.4, 0.1, 0]}]}, "focal": 50, "aperture": 2.8}}


def test_lens_inplace_same_pixels():
    from engine import lens
    rng = np.random.default_rng(1)
    for dtype in (np.uint8, np.uint16):
        img = rng.integers(0, np.iinfo(dtype).max + 1, (301, 420, 3), dtype=dtype)
        for name, block in LENSES.items():
            s = lens.sanitize(block)
            keep = img.copy()
            want = lens.apply(keep, s)
            assert np.array_equal(keep, img), "ohne inplace bleibt die Eingabe"
            assert not np.array_equal(want, img), name
            got = lens.apply(keep, s, inplace=True)
            assert got is keep and np.array_equal(got, want), (name, dtype)


def test_lens_memory():
    """Die Objektivkorrektur legt keine zweite Fassung der 16-Bit-Daten an, wenn sie die Daten überschreiben darf."""
    import tracemalloc
    base16 = np.random.default_rng(3).integers(0, 65536, (1600, 2400, 3), dtype=np.uint16)
    curve = np.linspace(0, 1, 4096, dtype=np.float32)
    tm._lut16_lin(), tm._enc_lut(np.zeros(1, np.float32))
    peak = {}
    for name, extra in (("ohne", None), ("mit", {"lens": LENSES["Handregler"]})):
        scene = tm.Scene(base16.copy(), curve)
        scene.private = True
        img = scene.image()
        tracemalloc.start()
        apply_corrections(img, corr(extra, highlights=-50), scene=scene, inplace=True)
        peak[name] = tracemalloc.get_traced_memory()[1]
        tracemalloc.stop()
    assert peak["mit"] - peak["ohne"] < 0.6 * base16.nbytes, {k: round(v / 1e6) for k, v in peak.items()}


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
