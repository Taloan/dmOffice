// [feature:officeribbon]
// Gemeinsames Menüband der Office-Editoren (Kennung officeribbon): welcher Befehl in welchem Reiter, in welcher Gruppe und an welcher
// Stelle steht. Nur Daten und Rechnung, ohne React und Browser; Name, Symbol und Farbe der gemeinsamen Befehle stehen in commands.ts, gezeichnet
// wird in OfficeRibbon.tsx. Die Texte sind deutsche Schlüssel für t().
// Regeln: Die Reiter haben überall dieselbe Folge, nur der vierte Platz gehört dem Modul. Fehlt ein Befehl, entfällt er, die übrigen behalten ihre
// Reihenfolge und rücken nach, es bleibt keine Lücke. Zwischenablage, Schrift und Ausrichtung sind in allen Modulen gleich breit.

export type Mod = 'doc' | 'sheet'
export const MODS: Mod[] = ['doc', 'sheet']
/** own: vierter Platz (Verweise, Daten …); ab shape nur bei Auswahl */
export type TabId = 'start' | 'insert' | 'layout' | 'own' | 'review' | 'view' | ContextTab
export type ContextTab = 'band' | 'shape' | 'table' | 'picture' | 'chart' | 'smartart' | 'chartData'
export const TABS: TabId[] = ['start', 'insert', 'layout', 'own', 'review', 'view']
/** Reiter bei Auswahl, in dieser Folge hinter den festen; band: Solange eine Kopf- oder Fußzeile bearbeitet wird */
export const CONTEXT: Record<Mod, ContextTab[]> = { doc: ['band', 'shape', 'table', 'picture', 'chart', 'smartart'], sheet: ['table', 'picture', 'chart', 'smartart'] }

const LABEL: Record<Exclude<TabId, 'own'>, string> = {
  start: 'ribbon|Start', insert: 'table|Einfügen', layout: 'Layout', review: 'office|Überprüfen', view: 'table|Ansicht',
  band: 'Kopf- und Fußzeile', shape: 'office|Form', table: 'office|Tabelle', picture: 'Bild', chart: 'Diagramm', smartart: 'SmartArt', chartData: 'table|Daten',
}
const OWN: Record<Mod, string> = { doc: 'office|Verweise', sheet: 'table|Daten' }
export const tabLabel = (mod: Mod, tab: TabId): string => tab === 'own' ? OWN[mod] : tab === 'table' && mod === 'sheet' ? 'Tabellenentwurf' : LABEL[tab]

/** Ein großer Knopf oder zwei Reihen kleiner Befehle */
export type Part = string | [string[], string[]]
export interface Group { id: string; name: string; parts: Part[]; /** Vorlagen: Platz, den sie mindestens brauchen, sonst TEMPLATES_ROOM */ room?: number }
const g = (id: string, name: string, ...parts: Part[]): Group => ({ id, name, parts })

const clip = g('clip', 'Zwischenablage', 'paste', [['cut', 'copy', 'pasteSpecial'], ['paint', 'clear']])
const find = g('find', 'Suchen', 'find')
const font = (end: string[]) => g('font', 'Schrift', [['font', 'size', 'grow', 'shrink'], ['bold', 'italic', 'underline', 'strike', 'sup', 'sub', 'color', ...end]])
const align = (a: string[], b: string[]) => g('align', 'Ausrichtung', [['left', 'center', 'right', ...a], b])

/**
 * Aufteilung je Modul. Befehle, die ein Modul gerade nicht anbietet (Schalter aus, noch nicht gebaut), entfallen beim Zeichnen.
 * Befehle aus commands.ts sind gemeinsam; alle anderen bringt das Modul als fertiges Element mit.
 */
export const LAYOUT: Record<Mod, Partial<Record<TabId, Group[]>>> = {
  doc: {
    start: [
      clip, font(['marker']), align(['justify'], []),
      g('para', 'office|Absatz', [['lists', 'bullets', 'numbers', 'checks', 'levels'], ['outdent', 'indent', 'spacing', 'paragraph']]),
      g('templates', 'Formatvorlagen', 'styles'), find,
    ],
    insert: [
      g('graphics', 'office|Grafik', 'picture', 'shapes', 'textbox'),
      g('tables', 'office|Tabellen', 'table', 'calc', 'calcValue'),
      g('charts', 'office|Diagramme', 'chart', 'smartart'),
      g('links', 'office|Text und Links', 'link', 'comment', 'field', 'rule'),
      // Befehle ohne eigenen Platz: bleiben erreichbar, web/tests/docRibbon.test.ts meldet sie
      g('more', 'Weitere Befehle', 'rest'),
    ],
    layout: [g('page', 'Seite', 'pageSetup', 'headFoot', 'pageBreak')],
    own: [g('toc', 'Inhaltsverzeichnis', 'toc', 'headNumbers'), g('refs', 'office|Verweise', 'footnote', 'crossRef')],
    review: [g('comments', 'Kommentare', 'comments'), g('changes', 'Änderungen', 'track', [['accept', 'prevChange'], ['reject', 'nextChange']], 'changes')],
    view: [g('show', 'Anzeige', 'paged'), g('zoom', 'Zoom', 'zoomOut', 'zoomIn', 'zoomFit')],
    table: [
      g('tableStyle', 'office|Tabelle', 'tableTools'),
      g('cells', 'office|Zeilen und Spalten', [['rowOver', 'colBefore', 'rowOff'], ['rowUnder', 'colAfter', 'colOff']]),
      g('object', 'office|Zellen', 'cellFill', 'toCalc', 'tableOff'),
    ],
    shape: [g('object', 'office|Form', 'boxText', 'altText', 'objectOff'), g('look', 'office|Aussehen', 'shapeFormat'), g('arrange', 'office|Anordnen', 'textWrap', 'order')],
    picture: [g('object', 'Bild', 'crop', 'pictureWidth', 'pictureFree', 'pictureLine', 'pictureText', 'pictureOff'), g('look', 'office|Aussehen', 'shapeFormat'), g('arrange', 'office|Anordnen', 'textWrap', 'order')],
    chart: [g('object', 'Diagramm', 'chartEdit', 'chartOff')],
    smartart: [g('object', 'SmartArt', 'smartEdit', 'smartOff')],
    band: [g('band', 'Kopf- und Fußzeile', 'bandTools')],
  },
  sheet: {
    start: [
      clip, font(['fill', 'borders']), align(['merge'], ['top', 'middle', 'bottom', 'wrap']),
      g('own', 'table|Zahl', [['numberFormat'], ['currency', 'percent', 'lessDigits', 'moreDigits']], 'sum'),
      { ...g('templates', 'office|Vorlagen', 'conds', 'tableStyles', 'cellStyles'), room: 300 }, find,
    ],
    insert: [
      g('graphics', 'office|Grafik', 'picture'),
      g('tables', 'office|Tabellen', 'table', 'pivot'),
      g('charts', 'office|Diagramme', 'chart', 'smartart'),
      g('links', 'office|Text und Links', 'link', 'comment', 'functions'),
      g('own', 'office|Zeilen und Spalten', 'rowAbove', 'rowBelow', 'colLeft', 'colRight', 'delRow', 'delCol'), g('sheets', 'office|Blatt', 'newSheet'),
      // Wie im Dokument, web/tests/sheetRibbon.test.ts meldet sie
      g('more', 'Weitere Befehle', 'rest'),
    ],
    layout: [g('page', 'Seite', 'pageSetup', 'breaks', 'headFoot', 'printArea', 'printTitles', 'print'), g('cells', 'office|Zellen', 'rowHeight', 'colWidth', 'turn')],
    own: [
      g('sort', 'office|Sortieren', 'sortUp', 'sortDown', 'sortMore'), g('filter', 'office|Filter', 'filter', 'showAll'), g('outline', 'office|Gliederung', 'group', 'ungroup'),
      g('rules', 'office|Regeln', 'names', 'pickList', 'inputRules'), g('calc', 'office|Rechnen', 'total', 'split', 'fillSeries'),
    ],
    review: [g('comments', 'Kommentare', 'comments')],
    view: [g('freeze', 'office|Fixieren', 'freezeRow', 'freezeCol', 'freezeBoth', 'freezeOff'), g('show', 'Anzeige', 'hide'), g('zoom', 'Zoom', 'zoomOut', 'zoomIn')],
    table: [g('tableStyle', 'office|Tabelle', 'tableName', 'tableTools'), g('options', 'Optionen', 'tableOptions'), g('templates', 'Tabellenvorlagen', 'tableLooks')],
    picture: [g('object', 'Bild', 'pictureText', 'pictureTextOff', 'pictureSize', 'pictureLoad', 'pictureOff')],
    chart: [g('object', 'Diagramm', 'chartEdit', 'chartOff')],
    smartart: [g('object', 'SmartArt', 'smartEdit', 'smartOff')],
  },
}

export const cmdsOf = (x: Group): string[] => x.parts.flatMap(p => typeof p === 'string' ? [p] : p.flat())
export const groupsOf = (mod: Mod, tab: TabId): Group[] => LAYOUT[mod][tab] ?? []

/** Auf dem Handy steht vorn, was beim Schreiben gebraucht wird: erst Fett und Kursiv, dann die Schriftart; die Zwischenablage gibt es dort auch am markierten Text. In allen Modulen gleich. */
const PHONE = ['font', 'align', 'para', 'own', 'templates', 'find', 'clip']
/** Gruppen eines Reiters mit den Befehlen, die es gerade gibt; leere entfallen */
export function shownGroups(mod: Mod, tab: TabId, has: (id: string) => boolean, phone = false): Group[] {
  const out = groupsOf(mod, tab).map(x => ({ ...x, parts: x.parts.flatMap((p): Part[] => {
    if (typeof p === 'string') return has(p) ? [p] : []
    const rows: Part = [p[0].filter(has), p[1].filter(has)]
    if (phone && x.id === 'font') rows.reverse()
    return rows.flat().length ? [rows] : []
  }) })).filter(x => x.parts.length)
  return phone && tab === 'start' ? PHONE.flatMap(id => out.filter(x => x.id === id)) : out
}
/** Reiter mit ihren Texten: ohne Befehl kein Reiter; context: was gerade gewählt ist */
export const officeTabs = (mod: Mod, has: (id: string) => boolean, context: ContextTab[] = []): [TabId, string][] =>
  [...TABS, ...CONTEXT[mod].filter(x => context.includes(x))].filter(x => shownGroups(mod, x, has).length).map(x => [x, tabLabel(mod, x)])
/** Der Reiter zur Auswahl geht mit ihr: Ist er entfallen, gilt der des jetzt Gewählten, sonst der feste Reiter davor */
export const nextTab = (mod: Mod, tab: TabId, fixed: TabId, context: ContextTab[] = []): TabId => {
  const mine: TabId[] = CONTEXT[mod], now: TabId[] = context
  return !mine.includes(tab) || now.includes(tab) ? tab : now[0] ?? fixed
}
/** Der gewählte Reiter; ist er entfallen (Auswahl aufgehoben), gilt der erste */
export const openTab = (tabs: [TabId, string][], tab: TabId): TabId => tabs.some(x => x[0] === tab) ? tab : tabs[0]?.[0] ?? 'start'

// ---- Breiten ----
/** Kleiner Knopf, Abstand, Farbknopf mit Pfeil und Feld für die Größe („13,5“) in Pixeln */
export const BTN = 32, GAP = 2, SPLIT = 41, SIZE_W = 70
/** So viel braucht die Schriftart mindestens */
const FONT_MIN = 130
export const wide = (id: string) => id === 'font' ? FONT_MIN : id === 'size' ? SIZE_W : id === 'color' || id === 'marker' || id === 'fill' ? SPLIT : BTN
const rowWidth = (row: string[]) => row.reduce((n, id) => n + wide(id) + GAP, -GAP)
/** Gruppen, die in allen Modulen an derselben Stelle stehen und gleich breit sind */
export const SHARED = ['clip', 'font', 'align'] as const
export type Shared = typeof SHARED[number]
export const isShared = (id: string): id is Shared => (SHARED as readonly string[]).includes(id)
/** Breite der zwei Reihen einer gemeinsamen Gruppe: Das Modul mit den meisten Befehlen gibt sie für alle vor */
export const rowsWidth = (id: Shared): number => Math.max(...MODS.flatMap(m => groupsOf(m, 'start').filter(x => x.id === id).flatMap(x => x.parts).flatMap(p => typeof p === 'string' ? [] : p.map(rowWidth))))
/** Die Schriftart füllt den Rest der ersten Reihe */
export const fontWidth = (): number => rowsWidth('font') - SIZE_W - 2 * BTN - 3 * GAP

// ---- Wenig Platz ----
/** So viel Platz behält die Leiste der Vorlagen, solange andere Gruppen noch zusammenklappen können */
export const TEMPLATES_ROOM = 260
/** Reiter „Start“: Diese Gruppen klappen nacheinander zu einem Knopf zusammen. Schrift und Suchen bleiben immer offen, danach rollt das Menüband. */
export const FOLD = ['own', 'para', 'templates', 'align', 'clip']
/** Reicht auch das nicht, teilen sich diese zwei Gruppen einen Knopf mit dem Namen der zweiten. So bleibt „Suchen“ auch bei 800 Pixeln zu sehen. */
export const JOIN = ['align', 'para'] as const
export interface Measure { id: string; /** Breite offen */ full: number; /** Breite als Knopf */ slim: number }
/** Welche Gruppen bei dieser Breite zusammenklappen. Andere Reiter klappen von rechts, ihre erste Gruppe bleibt offen. */
export function fold(tab: TabId, groups: Measure[], room: number): Set<string> {
  const order = tab === 'start' ? FOLD : groups.slice(1).map(x => x.id).reverse(), out = new Set<string>()
  let need = groups.reduce((n, x) => n + x.full, 0)
  for (const id of order) {
    if (need <= room) break
    const x = groups.find(y => y.id === id)
    if (x && x.slim < x.full) { out.add(id); need -= x.full - x.slim }
  }
  // Sind die Vorlagen ein Knopf, ist oft wieder Platz für eine Gruppe, die vor ihnen zusammengeklappt ist: Sie geht wieder auf, die zuletzt geklappte zuerst
  for (const id of [...out].reverse()) {
    const x = groups.find(y => y.id === id)!
    if (need + x.full - x.slim <= room) { out.delete(id); need += x.full - x.slim }
  }
  return out
}
/** Sind alle Gruppen in shut geklappt und es fehlt noch Platz? */
export function joins(tab: TabId, groups: Measure[], shut: Set<string>, room: number): boolean {
  return tab === 'start' && JOIN.every(id => shut.has(id) && groups.some(x => x.id === id)) && groups.reduce((n, x) => n + (shut.has(x.id) ? x.slim : x.full), 0) > room
}
// [/feature:officeribbon]
