"""RAW-Dateien: alle Dateianfänge, die LibRaw kennt, und immer dieselben Pixel (künstliche DNG)."""
import io
import sys
import threading
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from engine import jpegio, rawio  # noqa: E402
from engine.schema import sanitize  # noqa: E402
from synth_raw import XTRANS, camera_picture, dng  # noqa: E402

threading.stack_size(16 * 1024 * 1024)  # wie der Dienst (server.STACK): im Container hätten die Threads sonst nur 2 MB


def picture(h=300, w=450):
    rng = np.random.default_rng(2)
    return cv2.resize(rng.uniform(0.02, 0.8, (h // 30, w // 30, 3)), (w, h), interpolation=cv2.INTER_CUBIC).clip(0.01, 0.95)


def test_file_heads():
    light = picture()
    data = dng(light, camera_picture(light))
    assert rawio.is_raw(data)
    # Panasonic und Olympus schreiben TIFF mit eigener Kennung im Kopf; der Rest ist gleich aufgebaut
    for head in (b"IIU\0", b"IIRO", b"IIRS"):
        other = head + data[4:]
        assert rawio.is_raw(other), head
        out, info = jpegio.develop_jpeg(other, sanitize({}), max_edge=200)
        assert info["width"] == 200 and Image.open(io.BytesIO(out)).size == (200, 133), head
    tif, jpg = io.BytesIO(), io.BytesIO()
    Image.fromarray(camera_picture(light)).save(tif, "TIFF")
    Image.fromarray(camera_picture(light)).save(jpg, "JPEG")
    for plain in (tif.getvalue(), jpg.getvalue(), b"", b"IIU\0" + bytes(200), b"\0\0\0\x18ftypcrx " + bytes(200)):
        assert not rawio.is_raw(plain)


def test_same_pixels():
    """X-Trans: jede Entwicklung derselben Datei ergibt dieselben Pixel, auch wenn mehrere zugleich laufen."""
    import rawpy
    light = picture(900, 1350)
    data = dng(light, camera_picture(light), XTRANS, noise=0.02)
    with rawpy.imread(io.BytesIO(data)) as r:
        assert r.raw_pattern.shape == (6, 6)
    got = {True: [], False: []}

    def run():
        for half in got:
            for _ in range(3):
                out = rawio._decode(data, half=half)
                got[half].append(out[0] if isinstance(out, tuple) else out)
    threads = [threading.Thread(target=run) for _ in range(2)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    for half, all_ in got.items():
        assert all(np.array_equal(a, all_[0]) for a in all_), "halbe Größe" if half else "volle Größe"
    if sys.platform == "win32":  # danach rechnen andere Aufträge wieder auf allen Kernen
        import ctypes
        assert ctypes.CDLL("vcomp140.dll").omp_get_max_threads() == rawio._OMP[0][1]


class _Watched:
    """Geöffnetes RAW, das bei jeder Entwicklung festhält, mit wie vielen Threads sie läuft."""

    def __init__(self, raw, state, seen):
        self._raw, self._state, self._seen = raw, state, seen

    def __getattr__(self, name):
        return getattr(self._raw, name)

    def __enter__(self):
        self._raw.__enter__()
        return self

    def __exit__(self, *a):
        return self._raw.__exit__(*a)

    def postprocess(self, **kw):
        self._seen.append(self._state[0])
        return self._raw.postprocess(**kw)


def _pixels(data, corr, edge):
    out, _ = jpegio.develop_jpeg(data, sanitize(corr), max_edge=edge, quality=100)
    return np.asarray(Image.open(io.BytesIO(out)).convert("RGB"))


# [feature:photoprocess]
def test_same_pixels_process2():
    """X-Trans in Fassung 2: jede Entwicklung einer geöffneten Datei rechnet mit einem Thread, auch die zweite - nach der
    ersten meldet LibRaw das Muster nicht mehr. Vorschau, volle Größe und Analyse geben bei jedem Aufruf dieselben Pixel."""
    import types
    from engine import metrics
    light = picture(600, 900)
    data = dng(light, camera_picture(light), XTRANS, noise=0.02)
    plain = dng(light, camera_picture(light), noise=0.02)
    state, seen = [8], []
    real, omp = rawio.rawpy, rawio._OMP
    rawio.rawpy = types.SimpleNamespace(imread=lambda f: _Watched(real.imread(f), state, seen), ColorSpace=real.ColorSpace,
                                        HighlightMode=real.HighlightMode, ThumbFormat=real.ThumbFormat)
    rawio._OMP = [(lambda n: state.__setitem__(0, n), 8)]
    try:
        for d, want in ((data, {1}), (plain, {8})):
            for corr in ({"process": 2}, {"process": 2, "lens": {"camera": False}}):
                del seen[:]
                rawio._LOOKS.clear()
                rawio._CACHE.clear()
                for edge in (400, None, 400):
                    _pixels(d, corr, edge)
                assert len(seen) >= 3 and set(seen) == want, (want, seen)
                assert state[0] == 8, "danach wieder alle Kerne"
    finally:
        rawio.rawpy, rawio._OMP = real, omp

    def all_ways():
        g = {"shadows": 40, "highlights": -30}
        out = [_pixels(data, {"process": 2, "global": g}, 400), _pixels(data, {"process": 2, "global": g}, None),
               _pixels(data, {"process": 2, "global": g, "lens": {"camera": False}}, 400),
               _pixels(data, {"process": 2, "global": g, "lens": {"camera": False}}, None)]
        rgb, _ = metrics.load_image(data, camera="full")
        return out + [rgb, metrics.load_scene(data, rgb.shape).base16]

    got = []

    def run():
        got.append(all_ways())
    for _ in range(2):
        rawio._LOOKS.clear()  # wie nach einem Neustart: Schätzwerte und Grundbild entstehen neu
        rawio._CACHE.clear()
        threads = [threading.Thread(target=run) for _ in range(2)]  # zwei Aufträge zugleich
        [t.start() for t in threads]
        [t.join() for t in threads]
        got.append(all_ways())  # und noch einmal mit gemerkten Werten
    for other in got[1:]:
        for way, (a, b) in enumerate(zip(got[0], other)):
            assert np.array_equal(a, b), way


def test_same_pixels_new_process():
    """Ein neuer Prozess kommt zu denselben Pixeln (gespeichertes Bild und Vorschau, Fassung 2)."""
    import hashlib
    import subprocess
    code = ("import sys, hashlib; sys.path.insert(0, sys.argv[1]); import test_rawio as t; "
            "d = t.dng(t.picture(600, 900), t.camera_picture(t.picture(600, 900)), t.XTRANS, noise=0.02); "
            "print(*[hashlib.sha1(t._pixels(d, {'process': 2, 'global': {'shadows': 40}}, e).tobytes()).hexdigest() for e in (None, 400)])")
    out = {subprocess.run([sys.executable, "-c", code, str(Path(__file__).resolve().parent)], capture_output=True, text=True,
                          check=True).stdout.strip() for _ in range(3)}
    light = picture(600, 900)
    data = dng(light, camera_picture(light), XTRANS, noise=0.02)
    here = " ".join(hashlib.sha1(_pixels(data, {"process": 2, "global": {"shadows": 40}}, e).tobytes()).hexdigest() for e in (None, 400))
    assert out == {here}, (out, here)
# [/feature:photoprocess]


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
