"""RAW-Dateien (Fuji .RAF, Sony .ARW und alles, was LibRaw kennt).

Die RAW-Daten werden einheitlich zu einem 8-Bit-sRGB-Bild entwickelt
(Kamera-Weißabgleich, lichterschonend, Ausrichtung angewendet). Auf dieses
Grundbild beziehen sich /analyze und /develop – genau wie bei einem JPG.
EXIF kommt aus dem eingebetteten Vorschau-JPEG der Kamera.
"""

from __future__ import annotations

import ctypes
import hashlib
import io
import sys
import threading
from collections import OrderedDict

import numpy as np
from PIL import Image, ImageOps

from .limits import ImageTooLarge, check_size, open_image
# [feature:photoprocess]
from . import camlook, highlights
from .tonemap import Scene, _enc_lut, _lut16_lin, to_gamut
# [/feature:photoprocess]

try:
    import rawpy
except ImportError:  # pragma: no cover
    rawpy = None

# Dateianfänge, bei denen LibRaw gefragt wird. Ein gewöhnliches TIFF lehnt es ab, dann öffnet Pillow die Datei.
_HEADS = (
    b"FUJIFILMCCD-RAW",                    # Fuji RAF
    b"II*\x00", b"MM\x00*",                # TIFF: ARW, NEF, CR2, DNG, PEF, SRW, 3FR, IIQ …
    b"IIU\x00",                            # Panasonic und Leica: RW2, RAW, RWL
    b"IIRO", b"IIRS", b"MMOR",             # Olympus ORF
    b"\x00MRM",                            # Minolta MRW
    b"FOVb",                               # Sigma X3F
)


def _params(half: bool) -> dict:
    return dict(
        half_size=half,
        use_camera_wb=True,
        output_color=rawpy.ColorSpace.sRGB,
        output_bps=16,                             # 16 Bit: Reserven für die Tonwertanpassung
        gamma=(2.4, 12.92),                        # sRGB-Kurve
        no_auto_bright=True,                       # Belichtung wie aufgenommen, Kurve kommt danach
        highlight_mode=rawpy.HighlightMode.Blend,  # ausgebrannte Kanäle mischen statt Magenta
    )


def _omp_limits() -> list:
    """Threadzahl der OpenMP-Bibliothek, mit der LibRaw rechnet: (setzen, übliche Zahl) je geladener Bibliothek."""
    names = []
    if sys.platform == "win32":
        names = ["vcomp140.dll"]
    else:
        try:
            with open("/proc/self/maps", encoding="utf-8") as f:
                names = sorted({ln.split(None, 5)[5].strip() for ln in f if "libgomp" in ln or "libomp" in ln or "libiomp" in ln})
        except (OSError, IndexError):
            pass
    out = []
    for name in names:
        try:
            lib = ctypes.CDLL(name)  # schon geladen: liefert dieselbe Bibliothek
            out.append((lib.omp_set_num_threads, int(lib.omp_get_max_threads())))
        except (OSError, AttributeError):
            pass
    return out


_OMP: list | None = None
_OMP_LOCK = threading.Lock()
_omp_single = 0  # Aufträge, die gerade mit einem Thread rechnen


def _xtrans(raw) -> bool:
    """Hat der Sensor das X-Trans-Muster (Fuji)? Gilt nur vor der ersten Entwicklung: danach meldet LibRaw für dieselbe
    geöffnete Datei kein Muster mehr. Wer mehrmals entwickelt, fragt deshalb einmal und gibt die Antwort mit."""
    return raw.raw_pattern is not None and raw.raw_pattern.shape == (6, 6)


def _develop16(raw, half: bool, single: "bool | None" = None, **extra) -> np.ndarray:
    """LibRaw entwickeln lassen, mit immer denselben Pixeln.

    Beim X-Trans-Muster (Fuji) schreiben mehrere Threads von LibRaw in dieselben Stellen, und wer zuerst kommt, wechselt von
    Lauf zu Lauf. Diese Sensoren rechnet deshalb ein Thread. single: Antwort von _xtrans, vor der ersten Entwicklung geholt."""
    global _OMP, _omp_single
    params = {**_params(half), **extra}
    if not (_xtrans(raw) if single is None else single):
        return raw.postprocess(**params)
    raw.raw_image  # das Entpacken darf weiter auf allen Kernen laufen
    with _OMP_LOCK:
        if _OMP is None:
            _OMP = _omp_limits()
        _omp_single += 1
        for put, _ in _OMP:
            put(1)
    try:
        return raw.postprocess(**params)
    finally:
        with _OMP_LOCK:
            _omp_single -= 1
            # Unter Windows gilt die Zahl für den ganzen Prozess: zurück erst nach dem letzten Auftrag, der sie braucht.
            # Sonst gilt sie je Thread, und jeder stellt seine eigene zurück.
            if not _omp_single or sys.platform != "win32":
                for put, usual in _OMP:
                    put(usual)


_LUMA = np.array([0.2126, 0.7152, 0.0722], np.float32)
_LUT_N = 4096
_ROLL_START = 0.94  # oberhalb: RAW-Abstufung behalten statt wie die Kamera abzuschneiden


def _tone_lut(base16: np.ndarray, camera: "Image.Image | np.ndarray | None") -> np.ndarray:
    """Tonwertkurve (Luminanz 0…1 → 0…1), die das RAW an das Kamera-JPG angleicht.

    Quantil-Abgleich der Helligkeitsverteilungen; ab _ROLL_START wird die
    Kurve weich zu Weiß geführt, damit RAW-Lichter Zeichnung behalten.
    """
    step = max(1, max(base16.shape[:2]) // 800)
    Yb = (base16[::step, ::step].astype(np.float32) / 65535.0) @ _LUMA
    grid = np.linspace(0, 1, _LUT_N, dtype=np.float32)
    q = np.linspace(0, 1, 1001)
    xb = np.quantile(Yb, q)
    if camera is not None:
        camera = camera if isinstance(camera, Image.Image) else Image.fromarray(camera)
        cam = np.asarray(camera.convert("RGB").resize((Yb.shape[1], Yb.shape[0]), Image.BILINEAR),
                         dtype=np.float32) / 255.0
        yt = np.quantile(cam @ _LUMA, q)
    else:
        # ohne Kamera-Vorschau: Mitteltöne auf normale Helligkeit (Median → 0,42), sanft
        k = float(np.clip(0.42 / max(np.median(Yb), 1e-4), 1.0, 8.0))
        yt = np.minimum(xb * k, 1.0)
    xb, idx = np.unique(xb, return_index=True)
    lut = np.interp(grid, xb, yt[idx]).astype(np.float32)
    lut = np.maximum.accumulate(lut)
    # Lichter: ab dem Punkt, an dem die Kurve _ROLL_START erreicht, linear zu (1, 1)
    hit = np.searchsorted(lut, _ROLL_START)
    if hit < _LUT_N - 1:
        x0 = grid[hit]
        lut[hit:] = _ROLL_START + (grid[hit:] - x0) / max(1.0 - x0, 1e-4) * (1.0 - _ROLL_START)
    return np.clip(lut, 0.0, 1.0)


# [feature:photoprocess]
_KNOTS = 129
_STIFF = 0.02


def _smooth_lut(lut: np.ndarray, base16: np.ndarray) -> np.ndarray:
    """Dieselbe Kurve ohne Knicke (Fassung 2).

    Wo ein Foto kaum Helligkeiten hat (zwischen dunklem Wald und hellem Himmel), ist der Quantil-Abgleich beliebig: flach,
    dann steil. Verschiebt ein Regler glatte Flächen dorthin, entstehen Ränder. Deshalb zählt jede Stelle der Kurve nach
    der Menge ihrer Bildpunkte, dazwischen und darüber verläuft sie möglichst gerade (geglättet über die zweite Ableitung)."""
    step = max(1, max(base16.shape[:2]) // 800)
    Yb = (base16[::step, ::step].astype(np.float32) / 65535.0) @ _LUMA
    x = np.linspace(0.0, 1.0, _KNOTS)
    mass = np.histogram(Yb, bins=_KNOTS, range=(-0.5 / (_KNOTS - 1), 1 + 0.5 / (_KNOTS - 1)))[0].astype(np.float64)
    w = np.minimum(mass / max(mass.mean(), 1.0), 3.0) + 1e-3
    w[0] = w[-1] = 50.0
    t = np.interp(x, np.linspace(0.0, 1.0, len(lut)), lut)
    t[-1] = 1.0  # oberhalb der hellsten Stelle des Fotos weiter bis Weiß, statt waagerecht zu enden
    D = np.diff(np.eye(_KNOTS), 2, axis=0) * (_KNOTS - 1) ** 2 / 100.0
    c = np.linalg.solve(np.diag(w) + _STIFF * D.T @ D, w * t)
    c = np.maximum.accumulate(np.clip(c, 0.0, 1.0))
    # zwischen den Stützstellen glatt (kubisch), damit auch die Steigung nicht springt
    g = np.linspace(0.0, 1.0, len(lut))
    s = np.gradient(c, x)
    i = np.minimum((g * (_KNOTS - 1)).astype(int), _KNOTS - 2)
    u, h = g * (_KNOTS - 1) - i, 1.0 / (_KNOTS - 1)
    out = ((1 + 2 * u) * (1 - u) ** 2 * c[i] + u * (1 - u) ** 2 * h * s[i] + u * u * (3 - 2 * u) * c[i + 1] + u * u * (u - 1) * h * s[i + 1])
    return np.maximum.accumulate(np.clip(out, 0.0, 1.0)).astype(np.float32)


# [/feature:photoprocess]
def _apply_lut(rgb16: np.ndarray, lut: np.ndarray, rows: int = 256) -> np.ndarray:
    """Kurve auf die Luminanz, Farbverhältnisse bleiben (streifenweise → wenig Speicher)."""
    h = rgb16.shape[0]
    out = np.empty(rgb16.shape, np.uint8)
    for y0 in range(0, h, rows):
        f = rgb16[y0:y0 + rows].astype(np.float32) * np.float32(1 / 65535.0)
        Y = f @ _LUMA
        Yn = lut[np.clip((Y * (_LUT_N - 1)).astype(np.int32), 0, _LUT_N - 1)]
        f *= (Yn / np.maximum(Y, 1e-5))[..., None]
        out[y0:y0 + rows] = (np.clip(f, 0.0, 1.0) * 255.0 + 0.5).astype(np.uint8)
    return out


def is_raw(data: bytes) -> bool:
    """RAF erkennt man an der Signatur; bei allen anderen Anfängen, die ein RAW haben kann, entscheidet LibRaw."""
    if rawpy is None:
        return False
    if data.startswith(_HEADS[0]):
        return True
    # Canon: CR3 ist ein ISO-Container mit eigener Marke, CRW trägt seine Kennung hinter der Bytefolge
    if data.startswith(_HEADS[1:]) or data[4:12] == b"ftypcrx " or data[6:14] == b"HEAPCCDR":
        try:
            with rawpy.imread(io.BytesIO(data)):
                return True
        except Exception:
            return False  # gewöhnliches TIFF oder unbekanntes Modell → Pillow
    return False


def size(data: bytes) -> tuple[int, int]:
    """Breite, Höhe des entwickelten (aufrechten) Bildes, ohne zu entwickeln."""
    try:
        with rawpy.imread(io.BytesIO(data)) as r:
            w, h = r.sizes.width, r.sizes.height
            return (h, w) if r.sizes.flip in (5, 6) else (w, h)
    except Exception as e:
        raise ValueError(f"RAW nicht lesbar: {e}") from e


_CACHE: "OrderedDict[str, tuple]" = OrderedDict()
_CACHE_LOCK = threading.Lock()
_CACHE_MAX = 4  # Grundbilder in halber Auflösung (~20–30 MB je Bild)


# [feature:photoprocess]
# Szenendaten merkt sich der Zwischenspeicher nur, wo sie jemand verlangt hat (dann ~60–90 MB je Bild)
def decode(data: bytes, *, half: bool = False, scene: bool = False, camera: str = ""):
    """RAW → aufrechtes RGB uint8 im Look des Kamera-JPGs; mit scene=True zusätzlich die Szenendaten dazu
    (Rückgabe dann: Bild, Scene). Halbe Auflösung wird gemerkt (Regler-Vorschauen derselben Datei).
    camera (Entwicklung in Fassung 2): "full" = Objektivkorrektur und Farben nach dem Kamerabild, "color" = nur Farben
    (ein eigenes Objektivprofil greift danach). Leer: Grundbild der Fassung 1, unverändert."""
    if not half:
        arr, sc = _decode(data, half=False, scene=scene, camera=camera)
        return (arr, sc) if scene else arr
    key = hashlib.sha1(data).hexdigest() + camera
    with _CACHE_LOCK:
        hit = _CACHE.get(key)
        if hit is not None:
            _CACHE.move_to_end(key)
    if hit is None or (scene and hit[1] is None):
        hit = _decode(data, half=True, scene=scene, camera=camera)
        with _CACHE_LOCK:
            _CACHE[key] = hit
            while len(_CACHE) > _CACHE_MAX:
                _CACHE.popitem(last=False)
    arr = hit[0].copy()  # Aufrufer dürfen in place arbeiten; die Szenendaten liest jeder nur
    return (arr, hit[1]) if scene else arr


def _scene(base16: np.ndarray, lut: np.ndarray, private: bool = False, grid: np.ndarray | None = None,
           matrix: np.ndarray | None = None) -> Scene:
    sc = Scene(base16, lut, grid, matrix)
    sc.private = private  # volle Größe wird nicht gemerkt und darf überschrieben werden
    return sc


def _decode(data: bytes, *, half: bool = False, scene: bool = True, camera: str = "") -> tuple:
    """RAW → (Grundbild uint8 im Look des Kamera-JPGs, Szenendaten). half=True: halbe Kantenlänge, schnell.
    Ohne scene bleiben die 16-Bit-Daten nicht im Speicher (zweiter Wert None).

    Die Tonwertkurve wird immer aus der halben Auflösung bestimmt, damit Vorschau,
    Analyse und Vollauflösung exakt dieselbe Grundentwicklung bekommen.
    """
    if camera:
        return _decode_camera(data, half=half, scene=scene, optics=camera == "full")
# [feature:photoprocess:else]
# def decode(data: bytes, *, half: bool = False) -> np.ndarray:
#     """RAW → aufrechtes RGB uint8 im Look des Kamera-JPGs. Halbe Auflösung wird gemerkt (Regler-Vorschauen derselben Datei)."""
#     if not half:
#         return _decode(data, half=False)
#     key = hashlib.sha1(data).hexdigest()
#     with _CACHE_LOCK:
#         hit = _CACHE.get(key)
#         if hit is not None:
#             _CACHE.move_to_end(key)
#     if hit is None:
#         hit = _decode(data, half=True)
#         with _CACHE_LOCK:
#             _CACHE[key] = hit
#             while len(_CACHE) > _CACHE_MAX:
#                 _CACHE.popitem(last=False)
#     return hit.copy()  # Aufrufer dürfen in place arbeiten
#
#
# def _decode(data: bytes, *, half: bool = False) -> np.ndarray:
#     """RAW → Grundbild uint8 im Look des Kamera-JPGs. half=True: halbe Kantenlänge, schnell.
#
#     Die Tonwertkurve wird immer aus der halben Auflösung bestimmt, damit Vorschau,
#     Analyse und Vollauflösung exakt dieselbe Grundentwicklung bekommen.
#     """
# [/feature:photoprocess]
    try:
        with rawpy.imread(io.BytesIO(data)) as r:
            check_size(r.sizes.width, r.sizes.height)  # vor dem Entwickeln
            half16 = _develop16(r, True)
        cam = embedded_jpeg(data)
        if cam is not None:
            cam = ImageOps.exif_transpose(cam)  # Vorschau-JPG hat eigene Ausrichtung
        lut = _tone_lut(half16, cam)
        if half:
            # [feature:photoprocess]
            return _apply_lut(half16, lut), (_scene(half16, lut) if scene else None)
            # [feature:photoprocess:else]
            # return _apply_lut(half16, lut)
            # [/feature:photoprocess]
        del half16
        with rawpy.imread(io.BytesIO(data)) as r:
            full16 = _develop16(r, False)
        # [feature:photoprocess]
        return _apply_lut(full16, lut), (_scene(full16, lut, private=True) if scene else None)
        # [feature:photoprocess:else]
        # return _apply_lut(full16, lut)
        # [/feature:photoprocess]
    except ImageTooLarge:
        raise
    except Exception as e:
        raise ValueError(f"RAW nicht lesbar: {e}") from e


# [feature:photoprocess]
_LOOKS: "OrderedDict[str, tuple]" = OrderedDict()  # Schätzwerte je Datei (Look, Kurve, Sensor), wenige kB
_LOOKS_MAX = 64


def _postprocess(data: bytes, half: bool, sensor: "tuple | None" = None, find: bool = False) -> "tuple[np.ndarray, tuple | None]":
    """16 Bit mit ergänzten Lichtern (highlights) in den Farben des Sensors und dessen Farbwerte (Matrix nach sRGB,
    Sättigung); find: sie erst bestimmen. Ohne sie bleibt es bei sRGB mit der Lichterbehandlung von LibRaw."""
    linear = dict(output_color=rawpy.ColorSpace.raw, gamma=(1, 1), highlight_mode=rawpy.HighlightMode.Ignore)
    with rawpy.imread(io.BytesIO(data)) as r:
        check_size(r.sizes.width, r.sizes.height)  # vor dem Entwickeln
        single = _xtrans(r)  # einmal je Datei: nach der ersten Entwicklung ist das Muster nicht mehr zu erkennen
        camlook.fix_hot_pixels(r)
        if not find:
            out = _develop16(r, half, single, **(linear if sensor is not None else {}))
        else:
            # Zwei Entwicklungen derselben geöffneten Datei, immer in dieser Reihenfolge. Die zweite kann anders ausfallen als
            # an einer frisch geöffneten (gemessen am künstlichen X-Trans-DNG der Tests in halber Größe, nicht an RAF oder
            # DNG einer Kamera): dann passen die Farbwerte nicht, sensor() lehnt ab, und es bleibt für diese Datei in jeder
            # Größe bei LibRaw.
            out = _develop16(r, half, single)
            cam16 = _develop16(r, half, single, **linear)
            sensor = highlights.sensor(r, cam16, out)
            if sensor is not None:
                out = cam16
            del cam16
    out = out if out.flags.writeable else out.copy()
    return (highlights.to_srgb16(out, *sensor, stay=True), sensor) if sensor is not None else (out, None)


def _srgb16(img16: np.ndarray, matrix: "np.ndarray | None") -> np.ndarray:
    """Szenendaten in den Farben des Sensors als sRGB (16 Bit, in den Wertebereich eingepasst), für die Schätzungen."""
    if matrix is None:
        return img16
    out = np.empty_like(img16)
    for y0 in range(0, img16.shape[0], 256):
        lin = _lut16_lin()[img16[y0:y0 + 256]] @ matrix.T
        out[y0:y0 + 256] = (_enc_lut(to_gamut(lin)) * np.float32(65535.0) + np.float32(0.5)).astype(np.uint16)
    return out


def _optics16(img16: np.ndarray, look: camlook.CamLook) -> np.ndarray:
    if look.geometry is not None:
        camlook.warp16(img16, look.geometry)
    if look.vignette is not None:
        camlook.devignette16(img16, look.geometry, look.vignette)
    return img16


def _decode_camera(data: bytes, *, half: bool, scene: bool, optics: bool) -> "tuple[np.ndarray, Scene | None]":
    """Grundbild der Fassung 2: Fehlpunkte entfernt, Objektivkorrektur und Farben nach dem Kamerabild (camlook)."""
    key = hashlib.sha1(data).hexdigest() + ("o" if optics else "")
    try:
        with _CACHE_LOCK:
            known = _LOOKS.get(key)
        img16 = None
        if known is None or half:
            img16, sensor = _postprocess(data, True, known[2] if known else None, find=known is None)
        if known is None:
            known = (*_estimate(data, img16, optics, sensor[0] if sensor else None), sensor)
            with _CACHE_LOCK:
                _LOOKS[key] = known
                while len(_LOOKS) > _LOOKS_MAX:
                    _LOOKS.popitem(last=False)
        elif half and optics:
            _optics16(img16, known[0])
        look, lut, sensor = known
        if not half:
            del img16
            img16, _ = _postprocess(data, False, sensor)
            if optics:
                _optics16(img16, look)
        sc = _scene(img16, lut, private=not half, grid=look.grid, matrix=sensor[0] if sensor else None)
        return sc.image(), (sc if scene else None)
    except ImageTooLarge:
        raise
    except Exception as e:
        raise ValueError(f"RAW nicht lesbar: {e}") from e


def _estimate(data: bytes, half16: np.ndarray, optics: bool,
              matrix: "np.ndarray | None" = None) -> "tuple[camlook.CamLook, np.ndarray]":
    """Objektivwerte, Tonwertkurve und Farbgitter eines Fotos. Entzerrt half16 dabei in place (wenn optics).
    matrix: half16 liegt in den Farben des Sensors (siehe tonemap.Scene); geschätzt wird an sRGB."""
    im = embedded_jpeg(data)
    if im is None:
        return camlook.CamLook(), _tone_lut(_srgb16(half16, matrix), None)
    cam = np.asarray(ImageOps.exif_transpose(im).convert("RGB"))
    del im
    srgb = _srgb16(half16, matrix)
    seen = camlook.estimate_optics(srgb, _apply_lut(srgb, _tone_lut(srgb, cam)), cam)
    del srgb
    # Kurve und Farben immer am korrigierten Bild bestimmen: sonst hielte der Vergleich dunkle Ecken für einen Farbton
    fixed = _optics16(half16 if optics else half16.copy(), seen)
    step = max(1, max(fixed.shape[:2]) // 800)   # nur die Bildpunkte, die die Kurve ansieht
    srgb = _srgb16(fixed[::step, ::step], matrix)
    lut = _smooth_lut(_tone_lut(srgb, cam), srgb)
    del srgb
    pair = camlook.aligned(seen, Scene(fixed, lut, matrix=matrix).image(), cam)
    if pair is not None:
        seen.grid = camlook.estimate_grid(pair[0].astype(np.float32) / 255.0, pair[1].astype(np.float32) / 255.0)
    return seen, lut


# [/feature:photoprocess]
def embedded_jpeg(data: bytes) -> Image.Image | None:
    """Das von der Kamera eingebettete Vorschau-JPEG (enthält die EXIF-Daten)."""
    try:
        with rawpy.imread(io.BytesIO(data)) as r:
            th = r.extract_thumb()
        if th.format == rawpy.ThumbFormat.JPEG:
            return open_image(th.data)  # übergroße Vorschau → None
    except Exception:
        pass
    return None


def exif_bytes_for_output(data: bytes, width: int, height: int) -> bytes | None:
    """EXIF der Kamera für das fertige JPG: Ausrichtung ist angewendet → Orientation 1, Maße angepasst."""
    im = embedded_jpeg(data)
    if im is None:
        return None
    try:
        ex = im.getexif()
        ex[0x0112] = 1
        sub = ex.get_ifd(0x8769)
        sub[0xA002], sub[0xA003] = width, height   # PixelXDimension / PixelYDimension
        return ex.tobytes()
    except Exception:
        return None
