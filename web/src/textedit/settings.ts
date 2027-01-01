// Einstellungen des Texteditors je Benutzer (UiPrefs.textEdit, prefs.ts): gelten für jede Datei, bis man sie ändert. Einzelne Angaben
// lassen sich je Sprache abweichend festlegen (byLang). Ohne CodeMirror, damit sie sich prüfen lassen.
// Gespeichert werden nur Wahrheitswerte und Zahlen (und unter byLang je Sprache ein kleines Objekt daraus).

/** Was sich je Sprache abweichend festlegen lässt */
export interface LangSettings { wrap?: boolean; lineNumbers?: boolean; tabs?: boolean; width?: number }

export interface TextSettings {
  lineNumbers: boolean
  /** Lange Zeilen am Fensterrand umbrechen */
  wrap: boolean
  /** Leerzeichen und Tabs als Zeichen zeigen */
  whitespace: boolean
  /** Zeile mit der Schreibmarke hervorheben */
  activeLine: boolean
  /** Zusammengehörige Klammern hervorheben, schließende Klammern und Anführungszeichen ergänzen */
  brackets: boolean
  /** Einrückung aus der Datei erraten; sonst gelten tabs und width */
  detectIndent: boolean
  /** Mit Tab einrücken (sonst mit Leerzeichen) */
  tabs: boolean
  /** Breite eines Tabs und Schritt der Einrückung */
  width: number
  /** Schriftgröße in Prozent */
  zoom: number
  /** Blöcke lassen sich am Rand ein- und ausklappen */
  fold: boolean
  /** Senkrechte Linien an den Stufen der Einrückung */
  guides: boolean
  /** Beim Tippen Wörter aus der Datei und der Sprache vorschlagen */
  complete: boolean
  /** Format prüfen (JSON, XML, YAML, CSV) */
  check: boolean
  /** Zeilen am Rand markieren, die seit dem Speichern geändert sind */
  changes: boolean
  /** Beim Drucken Zeilennummern mitdrucken */
  printNumbers: boolean
  /** Schrift: Stelle in FONTS */
  font: number
  /** Schriftgröße in Pixel bei 100 % */
  size: number
  /** Darstellung des Texteditors: 0 wie dmOffice, 1 hell, 2 dunkel */
  look: number
  /** Vorschläge: 0 Wörter der Datei und Sprache, 1 nur Sprache, 2 nur Wörter der Datei */
  completeMode: number
  /** Vorschläge ab so vielen getippten Zeichen */
  completeFrom: number
  /** Vorschlag mit Tab oder Enter übernehmen */
  completeTab: boolean
  completeEnter: boolean
  /** Kurze Liste: höchstens SHORT_LIST Vorschläge */
  completeShort: boolean
  /** Parameter einer Funktion der Datei zeigen, während man ihren Aufruf tippt */
  params: boolean
  /** Für Zahlen nichts vorschlagen */
  noNumbers: boolean
  /** Von selbst schließen: ( [ { " ' und Endmarken in HTML und XML */
  closeRound: boolean
  closeSquare: boolean
  closeCurly: boolean
  closeDouble: boolean
  closeSingle: boolean
  closeTags: boolean
  /** Eigene Zeichenpaare: Nummer des linken und rechten Zeichens (Unicode), 0 = keines */
  pair1l: number
  pair1r: number
  pair2l: number
  pair2r: number
  pair3l: number
  pair3r: number
  byLang: Record<string, LangSettings>
}

export const DEFAULTS: TextSettings = {
  lineNumbers: true, wrap: false, whitespace: false, activeLine: true, brackets: true, detectIndent: true, tabs: false, width: 4, zoom: 100,
  fold: true, guides: true, complete: true, check: true, changes: true, printNumbers: false, font: 0, size: 13, look: 0, byLang: {},
  completeMode: 0, completeFrom: 1, completeTab: true, completeEnter: true, completeShort: false, params: true, noNumbers: true,
  closeRound: true, closeSquare: true, closeCurly: true, closeDouble: true, closeSingle: true, closeTags: false,
  pair1l: 0, pair1r: 0, pair2l: 0, pair2r: 0, pair3l: 0, pair3r: 0,
}
/** Länge der Liste der Vorschläge: gewöhnlich und kurz */
export const LONG_LIST = 40, SHORT_LIST = 8
export const ZOOM_MIN = 50, ZOOM_MAX = 300
export const WIDTHS = [2, 3, 4, 8]
export const SIZES = [9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24]

/** Schriften mit fester Zeichenbreite, die auf den Geräten vorhanden sind (dieselben wie office/doc/fonts.ts für Courier New und ihre
 * Verwandten); nachgeladen wird keine. Die erste ist die Vorgabe: die beste, die das Gerät hat */
const REST = 'Consolas, "SF Mono", Menlo, "DejaVu Sans Mono", "Liberation Mono", monospace'
export const FONTS: { name: string; css: string }[] = [
  { name: 'Standard', css: `"Cascadia Mono", "Cascadia Code", ${REST}` },
  { name: 'Cascadia Mono', css: `"Cascadia Mono", ${REST}` },
  { name: 'Cascadia Code', css: `"Cascadia Code", ${REST}` },
  { name: 'Consolas', css: REST },
  { name: 'Courier New', css: '"Courier New", "Liberation Mono", Cousine, Courier, monospace' },
  { name: 'Lucida Console', css: `"Lucida Console", ${REST}` },
  { name: 'DejaVu Sans Mono', css: `"DejaVu Sans Mono", ${REST}` },
]

const bool = (v: unknown, d: boolean) => typeof v === 'boolean' ? v : d
const clamp = (v: unknown, lo: number, hi: number, d: number) => typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, unknown>

/** Abweichungen einer Sprache: nur bekannte Angaben, leere Einträge fallen weg */
function readLang(raw: unknown): LangSettings | null {
  const r = obj(raw), out: LangSettings = {}
  if (typeof r.wrap === 'boolean') out.wrap = r.wrap
  if (typeof r.lineNumbers === 'boolean') out.lineNumbers = r.lineNumbers
  if (typeof r.tabs === 'boolean') out.tabs = r.tabs
  if (typeof r.width === 'number' && Number.isFinite(r.width)) out.width = clamp(r.width, 1, 16, 4)
  return Object.keys(out).length ? out : null
}

/** Gespeicherte Angaben prüfen: Unbekanntes und Unsinniges fällt auf die Vorgabe zurück */
export function readSettings(raw: unknown): TextSettings {
  const r = obj(raw), d = DEFAULTS, byLang: Record<string, LangSettings> = {}
  // Wer das Ergänzen von Klammern früher abgewählt hat (brackets), behält das für jedes einzelne Zeichen, bis er es dort ändert
  const close = bool(r.brackets, true)
  for (const [id, x] of Object.entries(obj(r.byLang)).slice(0, 200)) { const l = /^[a-z0-9]{1,24}$/.test(id) ? readLang(x) : null; if (l) byLang[id] = l }
  return {
    lineNumbers: bool(r.lineNumbers, d.lineNumbers), wrap: bool(r.wrap, d.wrap), whitespace: bool(r.whitespace, d.whitespace), activeLine: bool(r.activeLine, d.activeLine),
    brackets: bool(r.brackets, d.brackets), detectIndent: bool(r.detectIndent, d.detectIndent), tabs: bool(r.tabs, d.tabs),
    width: clamp(r.width, 1, 16, d.width), zoom: clamp(r.zoom, ZOOM_MIN, ZOOM_MAX, d.zoom),
    fold: bool(r.fold, d.fold), guides: bool(r.guides, d.guides), complete: bool(r.complete, d.complete), check: bool(r.check, d.check), changes: bool(r.changes, d.changes),
    printNumbers: bool(r.printNumbers, d.printNumbers), font: clamp(r.font, 0, FONTS.length - 1, d.font), size: clamp(r.size, SIZES[0], SIZES[SIZES.length - 1], d.size), look: clamp(r.look, 0, 2, d.look), byLang,
    completeMode: clamp(r.completeMode, 0, 2, d.completeMode), completeFrom: clamp(r.completeFrom, 1, 9, d.completeFrom),
    completeTab: bool(r.completeTab, d.completeTab), completeEnter: bool(r.completeEnter, d.completeEnter), completeShort: bool(r.completeShort, d.completeShort),
    params: bool(r.params, d.params), noNumbers: bool(r.noNumbers, d.noNumbers),
    closeRound: bool(r.closeRound, close), closeSquare: bool(r.closeSquare, close), closeCurly: bool(r.closeCurly, close),
    closeDouble: bool(r.closeDouble, close), closeSingle: bool(r.closeSingle, close), closeTags: bool(r.closeTags, d.closeTags),
    pair1l: clamp(r.pair1l, 0, 0x10FFFF, 0), pair1r: clamp(r.pair1r, 0, 0x10FFFF, 0), pair2l: clamp(r.pair2l, 0, 0x10FFFF, 0),
    pair2r: clamp(r.pair2r, 0, 0x10FFFF, 0), pair3l: clamp(r.pair3l, 0, 0x10FFFF, 0), pair3r: clamp(r.pair3r, 0, 0x10FFFF, 0),
  }
}

/** Dunkel zeichnen? Die eigene Darstellung des Texteditors geht vor, sonst gilt die von dmOffice (appDark) */
export const darkFor = (look: number, appDark: boolean) => look === 1 ? false : look === 2 ? true : appDark

/** Was für eine Datei dieser Sprache gilt: die allgemeinen Angaben, überlagert von denen der Sprache */
export const forLang = (s: TextSettings, lang: string): TextSettings => { const l = s.byLang[lang]; return l ? { ...s, ...l } : s }

/** Eine Angabe ändern, dort, wo sie für diese Sprache gerade herkommt: in der Abweichung der Sprache, wenn es eine gibt, sonst allgemein */
export function patchFor(s: TextSettings, lang: string, patch: Partial<TextSettings>): TextSettings {
  const own = s.byLang[lang], out = { ...s }, mine: LangSettings = { ...own }
  for (const [k, v] of Object.entries(patch) as [keyof TextSettings, never][]) { if (own && k in own) (mine as Record<string, unknown>)[k] = v; else out[k] = v }
  return own ? { ...out, byLang: { ...s.byLang, [lang]: mine } } : out
}

/** Abweichung einer Sprache setzen; undefined in einer Angabe heißt „wie allgemein“ */
export function setLang(s: TextSettings, lang: string, l: LangSettings): TextSettings {
  const byLang = { ...s.byLang }, clean = readLang(l)
  if (clean) byLang[lang] = clean; else delete byLang[lang]
  return { ...s, byLang }
}

/** Nächste Zoomstufe: in Schritten von 10 */
export const zoomStep = (zoom: number, dir: 1 | -1) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(zoom / 10) * 10 + dir * 10))
