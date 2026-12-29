# Photo-Engine

HTTP-Dienst, der ein Foto beurteilt und Korrekturwerte als JSON liefert – **ohne KI-Dienst**.
Die Engine misst selbst (Histogramm, Clipping, Weißabgleich an neutralen Flächen, Dunst,
Schärfe/Rauschen, Gesicht/Motiv, Horizont), ordnet die Szene ein (Gegenlicht, Nacht,
Abendlicht, High-Key, Dunst, Porträt, Landschaft, flau) und leitet daraus Reglerwerte ab.
Anschließend simuliert sie ihre Vorschläge an einer Vorschau und regelt nach, bis
Helligkeit, Clipping, Motiv und Farbe im Zielbereich liegen.

Grundsätze: Natürlichkeit vor Effekt, Stimmung bleibt, Motiv gut erkennbar, Lichter nicht
ausbrennen, Schatten nicht absaufen, JPG-gerecht moderat, lieber zu wenig als zu viel.

## Start

```bash
pip install -r requirements.txt
python -m engine.server --host 127.0.0.1 --port 8765
```

Docker: `docker build -t photo-engine . && docker run -p 8765:8765 photo-engine`

| Umgebungsvariable | Standard | Bedeutung |
|---|---|---|
| `PHOTO_ENGINE_HOST` / `PHOTO_ENGINE_PORT` | 127.0.0.1 / 8765 (Docker: 0.0.0.0) | Adresse |
| `PHOTO_ENGINE_TOKEN` | – | wenn gesetzt, ist Header `X-Api-Key` Pflicht (POST) |
| `PHOTO_ENGINE_MAX_JOBS` | 2 | gleichzeitige `/develop`-Aufträge (Speicher) |
| `PHOTO_ENGINE_MODELS` | `./models` | Ordner für optionales Gesichtsmodell |
| `PHOTO_ENGINE_MAX_PIXELS` | 210000000 | Größte Bildfläche für `/develop` in Vollauflösung, darüber HTTP 413 |

Speicherbedarf (streifenweise Verarbeitung), gemessene Spitze des Prozesses bei einem Auftrag: JPG 24 MP ≈ 0,35 GB,
45 MP ≈ 0,5 GB, 119 MP ≈ 1,25 GB; RAW 24 MP ≈ 0,5 GB, 45 MP ≈ 0,9 GB. Empfehlung: 1,5 GB Limit bei
`PHOTO_ENGINE_MAX_JOBS=1`, 2,5 GB bei 2 Aufträgen (über 100 MP besser nur einer).

## API

### `POST /analyze` → Korrektur-JSON
- Body = JPG/PNG, `Content-Type: image/jpeg`, lange Kante ≤ 1600 px (größer wird verkleinert).
  EXIF im Bild wird gelesen; zusätzlich/ersatzweise Header
  `X-Exif: {"iso":320,"exposure_time":0.002,"f_number":3.2,"focal_length":20.8,"datetime":"2026:10:27 17:30:00"}`
- oder JSON `{"image": "<base64>", "exif": {...}}`

```json
{
  "schema_version": "1.0",
  "analysis": "Szene: Gegenlicht, Motiv zu dunkel. …",
  "global": {"exposure_ev": 0.3, "contrast": -5, "highlights": -30, "shadows": 35, "whites": 5,
             "blacks": 0, "temperature_shift": 0, "tint_shift": 0, "vibrance": 5, "saturation": 0,
             "clarity": 5, "dehaze": 0, "sharpen": 20},
  "subject_adjustments": {"apply": true, "exposure_ev": 0.4, "shadows": 20,
                          "region": {"x": 0.31, "y": 0.12, "w": 0.38, "h": 0.6}, "source": "face"},
  "crop": {"straighten_deg": 0.0},
  "confidence": "high",
  "metrics": {"scene": ["backlight"], "luminance": {…}, "exif": {…}, "processing_ms": 640}
}
```

Bereiche: `exposure_ev` ±2 · Regler ±100 · `temperature_shift`/`tint_shift` ±50 · `sharpen` 0–100 ·
`straighten_deg` ±10 (positiv = gegen den Uhrzeigersinn) · `subject_adjustments.exposure_ev` ±1.
`region` ist normiert (0–1, Ursprung oben links) und bezieht sich auf das **aufrechte** Bild.
In der Praxis bleiben die Vorschläge deutlich innerhalb dieser Grenzen.

### `POST /refine` → nachjustiertes JSON (Runde 2, optional)
JSON `{"image": "<base64 der bearbeiteten Vorschau>", "previous": <JSON aus /analyze>, "exif": {...}}`.
Liefert wieder **absolute** Werte (bezogen auf das Original); nur Tonwerte, WB und Motiv werden
in halben Schritten nachgeregelt.

### `POST /preview` → JPG für Formate, die dmOffice selbst nicht liest

TIFF (auch 16 Bit, mehrseitig: erste Seite), aufrecht gedreht, verkleinert auf `max_edge` (Standard 2048), `quality` (Standard 90). Body: die Datei. dmOffice nutzt es für die Vorschaubilder von TIFF (Kennung `tiffpreview`). Zählt zu `PHOTO_ENGINE_MAX_JOBS`.

### `POST /develop` → fertiges JPG
- Body = Original-JPG, Header `X-Corrections: <JSON>`, Query `?max_edge=1400&quality=93`
- oder JSON `{"image": "<base64>", "corrections": {...}, "max_edge": 1400, "quality": 93}`

`corrections` darf unvollständig sein – fehlende Werte sind neutral.

| | ohne `max_edge` (Speichern) | mit `max_edge` (Vorschau) |
|---|---|---|
| Ausrichtung | Pixel in gespeicherter Ausrichtung, **Orientation bleibt** | aufrecht gedreht |
| Metadaten | EXIF/XMP/IPTC/ICC/COM byteweise übernommen (ohne APP14 Adobe, MPF) | nur ICC |
| Zeit (24 MP) | ≈ 10–15 s | ≈ 0,7–1,2 s bei 1400 px |

Antwort-Header: `X-Processing-Ms`, `X-Image-Width`, `X-Image-Height`, `X-Orientation`.
Hinweis: Ein eingebettetes EXIF-Vorschaubild zeigt weiter den alten Stand.
`crop.straighten_deg` wird angewendet – wer selbst dreht, schickt 0.

<!-- [feature:photoprocess] -->
### Fassungen der Entwicklung (`process`)

Gespeicherte Reglerwerte müssen dauerhaft dasselbe Bild ergeben. Darum gibt es die Entwicklung in zwei Fassungen:

- **Fassung 1** (Vorgabe, `engine/develop_v1.py`): der bisherige Stand. Er gilt für alle Werte ohne Angabe und wird
  nicht mehr verändert (`test/test_process.py` prüft das mit einer Prüfsumme).
- **Fassung 2** (`engine/develop.py`): Tiefen und Lichter als örtliche Tonwertanpassung, bei RAW auf den Daten vor der
  Wiedergabekurve (`engine/tonemap.py`); Dunst entfernen nach dem Luftlichtmodell (`engine/dehaze.py`). Sie rechnet nur,
  wenn im Korrektur-JSON `"process": 2` steht.

`/analyze?process=2` liefert einen Vorschlag für Fassung 2 und schreibt `"process": 2` ins Ergebnis; bei RAW ist das
der feste Stil mit Belichtung nach Bildhelligkeit (`engine/autostyle.py`). Ohne die Angabe bleibt der Vorschlag wie bisher.
Der Server setzt die Angabe nur mit der Kennung `photoprocess`; ausgeschaltet rechnet überall Fassung 1.

RAW in Fassung 2, bevor ein Regler wirkt:

- **Kamerabild als Vorlage** (`engine/camlook.py`): Verzeichnung, Randabfall und Farben nach dem eingebetteten JPG.
  Das Aufhellen der Ränder schiebt nichts über Weiß hinaus, es läuft vor Weiß aus (`VIGNETTE_ROLL`): Eine helle Fläche in
  der Bildecke behält ihre Abstufung, statt abgedunkelt als weiße Platte mit Rand zu erscheinen. Die Farben werden auch
  dort abgeglichen, wo der hellste Kanal hier wie im Kamerabild an Weiß stößt; sonst bekam Kerzenschein die Abweichung
  dunklerer Nachbarfarben und damit einen Grünstich, und ein heller blauer Himmel blieb blasser als im Kamerabild.
- **Szenendaten in den Farben des Sensors** (`engine/rawio.py`, `Scene.matrix`): Die Matrix nach sRGB schiebt kräftige
  helle Farben über Weiß, lange bevor ein Kanal des Sensors gesättigt ist (Kerzenschein: ab etwa 70 % der Sättigung).
  Schon beim Einlesen in sRGB gepresst, wurden sie von dort an blasser, und abgedunkelt stand um die Flamme eine blasse
  Platte mit Rand. Die Szenendaten bleiben deshalb in den Farben des Sensors, die Matrix wirkt erst in der Wiedergabe
  (`Scene.lin_rows` liefert sRGB, das über 1 hinausreichen darf). Mehr Speicher braucht das nicht
  (`test_strong_colour_below_saturation_darkened`).
- **Ausgebrannte Farbkanäle** (`engine/highlights.py`): Was ein Kanal aufgezeichnet hat, bleibt. Ausgebrannte Kanäle werden
  aus den noch aufgezeichneten ergänzt, mit dem Farbverhältnis der hellen, vollständig aufgezeichneten Umgebung (eine kleine
  Karte, vom Rand der Zone nach innen fortgesetzt). Fehlt eine solche Umgebung, gilt der Wert, der die schwächste Farbe
  ergibt. Vom ersten ausgebrannten Kanal bis zum ganz ausgebrannten Kern laufen Farbe und Helligkeit stetig zu Weiß aus:
  keine blasse Platte um Lampe, Kerze oder tiefe Sonne, kein Rand, den das Rauschen an der Sättigungsgrenze ausfranst
  (`test_no_plate_around_a_warm_light`). Brennt nach dem ersten ein zweiter Kanal aus, fällt er nicht schlagartig aus der
  Schätzung: Sein Wert bleibt als untere Grenze stehen und zählt umso weniger, je weiter der dritte über ihn hinauswächst
  (`LEAVE`). So entsteht kein heller Rand um die Sonne, wenn der Himmel zu ihr hin weißer wird als die Umgebung
  (`test_no_edge_where_the_second_channel_burns`). Der Kern bleibt neutral. Findet die Engine die Farbmatrix einer Kamera nicht
  sicher, gilt die Behandlung von LibRaw („Blend“).
- **Farben über Weiß** (`engine/tonemap.py`, `Scene`): Kräftige Farben werden blasser wie im Kamerabild, statt je Kanal
  abzuschneiden. Ist ein Kanal der Szene selbst ausgebrannt, wächst dieser Anteil mit dem Überlauf, damit aus einem glatten
  Himmel neben der Sonne kein Band wird. Blasse Farben, deren hellster Kanal gerade an Weiß stößt, bleiben davon
  ausgenommen (`STRONG`, `NEAR_PALE`): Ein fast weißer, warmer Abendhimmel behält Farbe und Verlauf
  (`test_pale_bright_colours_keep_their_colour`). Ist das Ziel dunkler als das Grundbild (Belichtung, Lichter), gilt die Kurve je
  Kanal im selben Verhältnis dunkler; sonst stand um eine abgedunkelte Kerze ein heller Ring.
- **Weiß bleibt Weiß:** Die Farben der Kamera lassen Weiß unverändert. Für helles Grau, das im Foto nicht vorkommt, gilt die
  Annahme, dass es seinen Farbton behält (`GREY_PRIOR`); zeigt das Foto dort Farben, überwiegt das Foto. So bekommt eine
  ausgebrannte Lichtquelle neben warmen Farben keinen kühlen Stich. Die Annahme kostet etwas Nähe zum Kamerabild: An zwei
  Aufnahmen mit hellen, fast neutralen Flächen wuchs der mittlere Abstand dort von 2,4 auf 2,6 und von 2,5 auf 2,9 (ΔE).
- **Abdunkeln ausgebrannter Stellen:** Die Belichtung ist eine Kurve auf dem fertigen Bild. Nahe Weiß kommen Helligkeit und
  Farbe beim Abdunkeln aus den Szenendaten (`Scene.above`, `NEAR_WHITE`): Der ausgebrannte Kern bleibt neutral und das
  Hellste, der Übergang zur Umgebung folgt der aufgenommenen Helligkeit, ohne Stufe am Rand der weißen Fläche
  (`test/test_highlights.py`). Dasselbe gilt für kräftige helle Farben, deren hellster Kanal im Grundbild über Weiß
  hinausreicht (`OVER_SCENE`): Kerzenschein, den das Grundbild gelb zeigt, wird abgedunkelt wieder orange, statt als
  gelb-olive Zone um einen orangen Ring stehen zu bleiben. JPG haben keine Szenendaten, dort bleibt es bei der Kurve.
- **Eigenes Objektivprofil und Handregler** wirken auf die Szenendaten vor der Wiedergabekurve; daraus entsteht das Grundbild.

Vorschau und volle Größe gehen vom selben Grundbild aus. Ein Regler ändert daran nur, was er soll: Der erste Schritt lässt
Schärfe, Retusche und kräftige Farben, wie sie sind (`test/test_scene.py`).

Gemessen in voller Auflösung mit allen Reglern (nur CPU, 45 MP): Fassung 2 braucht bei JPG etwa 1,5-mal, bei RAW rund
2,2-mal so viel Rechenzeit wie Fassung 1 (ein RAW auf einem Rechner mit 4 Kernen rund 50 s statt 23 s). Bei RAW bleiben die 16-Bit-Daten im Speicher (6 Byte je Pixel, bei 45
MP rund 270 MB). Die Objektivkorrektur überschreibt sie kanalweise und braucht keine zweite Fassung: Die Spitze liegt
bei 45 MP mit und ohne sie zwischen 0,9 und 1,0 GB. Kein neuronales Netz, keine neuen
Pakete.
<!-- [/feature:photoprocess] -->

### RAW-Dateien (Fuji `.RAF`, Sony `.ARW` und alles, was LibRaw kennt)

`/analyze` und `/develop` nehmen RAW-Dateien genauso entgegen wie JPGs (Body = Datei,
`Content-Type` beliebig, z. B. `application/octet-stream`). Die Engine erkennt das Format selbst.

- **Grundentwicklung:** 16 Bit, Kamera-Weißabgleich, sRGB. Die Tonwertkurve wird an das
  eingebettete Kamera-JPG angeglichen (gewohnter Look), nur der oberste Lichterbereich behält
  die RAW-Abstufung statt auszubrennen. Darauf wirken die Korrekturen wie bei einem JPG.
- **Ergebnis von `/develop`:** immer ein JPG, aufrecht (Orientation 1), sRGB-Profil; in
  Vollauflösung mit den Kamera-EXIF aus dem RAW (Maße angepasst). XMP/IPTC aus Sidecars
  werden nicht übernommen. **Das RAW selbst bleibt unverändert – das Ergebnis ist eine neue Datei.**
- **Immer dieselben Pixel:** Beim X-Trans-Muster (Fuji) hängt das Ergebnis von LibRaw davon ab, welcher Thread zuerst
  fertig ist. Diesen Schritt rechnet die Engine deshalb mit einem Thread. Gemessen dauert die volle Größe bei 16 und 26 MP
  dadurch 6 bis 8 s länger, Bayer-Sensoren betrifft es nicht. Das Muster stellt die Engine je geöffneter Datei einmal fest,
  vor der ersten Entwicklung: Danach meldet LibRaw es nicht mehr, und Fassung 2 entwickelt beim ersten Aufruf zweimal
  (`test/test_rawio.py` prüft Vorschau, volle Größe und Analyse, wiederholt, zugleich und in einem neuen Prozess).
- **Erkannt** werden RAF, TIFF-artige Dateien (ARW, NEF, CR2, DNG, PEF, SRW …), RW2/RWL, ORF, CR3, CRW, MRW und X3F.
  Geprüft mit echten Dateien: RAF, ARW, CR2, DNG, RW2. Sechs NEF einer Nikon Z f in High-Efficiency-Kompression konnte LibRaw 0.22.1 öffnen,
  aber nicht entpacken; `/develop` meldet dann „RAW nicht lesbar“.
- **Zeiten (33–40 MP):** `/analyze` 2–4 s, erste Vorschau ~3,5 s, weitere Vorschauen derselben
  Datei ~0,8 s (Grundbild wird für die letzten 4 Dateien gemerkt), Vollauflösung 20–30 s.
- **Speicher:** Vollauflösung 0,9 bis 1,0 GB Spitze bei 45 MP, auch mit Objektivkorrektur (LibRaw entwickelt mit 16 Bit).
- EXIF (Kamera, ISO, Zeit, Uhrzeit) stammt aus dem eingebetteten Vorschau-JPG.

### `GET /health`, `GET /schema`
Status, Version, aktiver Gesichtsdetektor · JSON-Schema der Antwort.
Fehler: `400 {"error": "…"}`, `401`, `500`.

## Aufbau

| Datei | Aufgabe |
|---|---|
| `engine/metrics.py` | „Auge“: Laden, EXIF, Kennzahlen, Motiv, Horizont |
| `engine/analyzer.py` | „Urteil“: Szene, Regeln, Gegenprüfung per Simulation, Runde 2 |
<!-- [feature:photoprocess] -->
| `engine/develop.py` | Umsetzung der Regler, Fassung 2; verteilt nach `process` |
<!-- [/feature:photoprocess] -->
| `engine/develop_v1.py` | Umsetzung der Regler, Fassung 1 - unverändert zu halten |
<!-- [feature:photoprocess] -->
| `engine/tonemap.py` | Tiefen und Lichter als örtliche Tonwertanpassung (Fassung 2) |
| `engine/highlights.py` | RAW: Lichter mit teilweise ausgebrannten Farbkanälen (Fassung 2) |
| `engine/camlook.py` | RAW: Objektivkorrektur und Farben nach dem Kamerabild (Fassung 2) |
| `engine/dehaze.py` | Dunst entfernen nach dem Luftlichtmodell (Fassung 2) |
| `engine/autostyle.py` | Vorschlag für RAW in Fassung 2: fester Stil, Belichtung nach Bildhelligkeit |
<!-- [/feature:photoprocess] -->
| `engine/jpegio.py` | Original entwickeln, Orientierung, Metadaten durchreichen |
| `engine/rawio.py` | RAW erkennen, mit Kamera-Look entwickeln, EXIF aus dem Vorschau-JPG |
| `engine/server.py` | HTTP (nur Standardbibliothek) |
| `client.py` | Beispiel-Aufrufer: Vorschau → /analyze → Vollauflösung (→ /refine) |
| `test/` | synthetische Testbilder und Testskripte |

Gesichter finden: YuNet (ONNX) sowie Haar-Kaskaden liegen in `models/` und sind im Image
enthalten – die Engine läuft autark ohne Nachladen. Details und Lizenzen: `models/README.md`.

## In dmOffice

Die Engine ist im dmOffice-Image enthalten und startet beim ersten Auftrag (`DmOffice.Server/Dav/PhotoEngineProcess.cs`): nur auf
127.0.0.1, mit einem Schlüssel je Start, ein Auftrag `/develop` gleichzeitig. Sie läuft auch für sich, etwa auf einem anderen Rechner;
dmOffice bekommt dann `PHOTO_ENGINE_URL` und optional `PHOTO_ENGINE_TOKEN`.

Lizenz: AGPL-3.0, wie dmOffice. Lizenzen der Modelle: `models/README.md`.
