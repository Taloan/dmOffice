// Was der Import von .odt liest und was ohne Wirkung ist. Alles andere fehlt im Dokument und wird gemeldet:
// Eine Datei mit Meldung überschreibt das Fenster von dmOffice Drive nicht. Neu gelesene Angaben hier auf „ohne Meldung“ setzen.
import { type Loss, type Rules, rules, sameBullet, tell } from '../docx/known.ts'
import type { Notes } from '../docx/notes.ts'
import { px } from './xml.ts'

export interface OdfElement { n: string; a: Record<string, string>; k: (OdfElement | string)[] }
type E = OdfElement
/** Eigenschaften einer Vorlage samt Eltern („paragraph.margin-top“) */
type Props = Record<string, string>
const kids = (e: E | undefined, n?: string): E[] => (e?.k.filter((x): x is E => typeof x !== 'string' && (!n || x.n === n))) ?? []
const CM = 96 / 2.54
const off = (a: number | undefined, b: number, by = 1) => Math.abs((a ?? 0) - b) > by
const unless = (ok: RegExp, ...loss: Loss) => (v: string): Loss | null => ok.test(v) ? null : loss
const amount = (...loss: Loss) => (v: string): Loss | null => Math.abs(px(v) ?? (parseFloat(v) || 0)) > .5 ? loss : null
const named = (told: Loss, key = 'text:name') => (x: E): Loss | null => /^_|^$/.test(x.a[key] ?? '') ? null : told

function props(notes: Notes, list: Rules<string>, p: Props, family: string) {
  for (const [key, v] of Object.entries(p)) if (key.startsWith(family + '.')) {
    const n = key.slice(family.length + 1), r = list.get(n)
    if (r === undefined) notes.add('other', '?' + n); else tell(notes, typeof r === 'function' ? r(v) : r)
  }
}

// ---------------- Text ----------------
/** Felder: Es bleibt der zuletzt gespeicherte Text */
export const FIELDS = new Set(`page-number page-count date time file-name title subject author-name author-initials chapter sequence variable-get variable-set variable-input user-defined initial-creator creation-date creation-time modification-date modification-time print-date print-time printed-by
  editing-duration editing-cycles word-count character-count paragraph-count table-count image-count object-count page-variable-get page-variable-set page-continuation bookmark-ref reference-ref sequence-ref note-ref style-ref text-input conditional-text creator description keywords sheet-name template-name expression measure
  database-display database-next database-row-select database-row-number database-name placeholder user-field-get user-field-input dde-connection table-formula execute-macro script meta-field sender-firstname sender-lastname sender-initials sender-title sender-position sender-email sender-phone-private
  sender-fax sender-company sender-phone-work sender-street sender-city sender-postal-code sender-country sender-state-or-province`.split(/\s+/))
const SHAPES = Object.fromEntries('custom-shape rect line polyline polygon regular-polygon path circle ellipse g connector caption page-thumbnail measure-shape scene'.split(' ').map(n => [n, ['objects'] as Loss]))
const INDEX: Loss = ['other', 'indexMark'], MARK = named(['bookmarks'])
const CONTROL = (x: E): Loss => ['controls', x.a['loext:checkbox'] === 'true' ? 'checkBox' : x.a['loext:dropdown'] === 'true' || x.a['loext:combobox'] === 'true' ? 'dropDown' : x.a['loext:date'] === 'true' ? 'datePicker' : 'textControl']
/** Im Text und zwischen den Absätzen. Was der Leser selbst meldet (Kommentare, Änderungen, Ausgeblendetes), steht hier ohne Meldung. */
const TEXT = rules<E>(`p h list table span s tab line-break frame note annotation annotation-end hidden-text hidden-paragraph tracked-changes change change-start change-end soft-page-break
  sequence-decls sequence-decl variable-decls user-field-decls bookmark-end reference-mark-end index-body index-title-template
  table-of-content illustration-index table-index object-index user-index alphabetical-index bibliography`, {
  ...SHAPES, bookmark: MARK, 'bookmark-start': MARK, 'reference-mark': ['bookmarks', 'refMark'], 'reference-mark-start': ['bookmarks', 'refMark'], a: x => x.a['office:title'] ? ['other', 'tooltip'] : null, ruby: ['other', 'ruby'],
  'user-index-mark': INDEX, 'user-index-mark-start': INDEX, 'user-index-mark-end': null, 'alphabetical-index-mark': INDEX, 'alphabetical-index-mark-start': INDEX, 'alphabetical-index-mark-end': null, 'toc-mark': INDEX, 'toc-mark-start': INDEX, 'toc-mark-end': null, 'alphabetical-index-auto-mark-file': INDEX,
  forms: x => kids(x).length ? ['controls', 'formField'] : null, control: ['controls', 'formField'], fieldmark: ['controls', 'formField'], 'fieldmark-start': ['controls', 'formField'], 'fieldmark-end': null, 'drop-down': ['controls', 'dropDown'], 'content-control': CONTROL,
  'bibliography-mark': ['other', 'sources'], meta: ['controls', 'xmlTag'], 'dde-connection-decls': ['objects'], 'event-listeners': ['other', 'events'], 'numbered-paragraph': ['numberText'],
  section: x => x.a['text:protected'] === 'true' ? ['protection', 'parts'] : kids(x, 'section-source').length ? ['other', 'subDoc'] : /^(none|condition)$/.test(x.a['text:display'] ?? '') ? ['other', 'condition'] : ['other', 'section'], 'section-source': null,
})
export function textLoss(notes: Notes, x: E) {
  if (FIELDS.has(x.n)) return
  const r = TEXT.get(x.n)
  if (r === undefined) notes.add('other', '?' + x.n); else tell(notes, typeof r === 'function' ? r(x) : r)
}
/** Zu diesen Elementen gehört kein Text des Dokuments */
export const SILENT = new Set('sequence-decls variable-decls user-field-decls dde-connection-decls forms event-listeners section-source tracked-changes annotation-end soft-page-break alphabetical-index-auto-mark-file'.split(' '))

// ---------------- Zeichen ----------------
const CHARS = rules<string>(`font-name font-family font-family-generic font-pitch font-style-name font-charset font-size font-size-rel font-weight font-style color background-color language country script rfc-language-tag letter-kerning use-window-font-color
  hyphenation-remain-char-count hyphenation-push-char-count hyphenation-word-char-count hyphenation-no-caps hyphenation-no-last-word hyphenation-zone hyphenation-compound-remain-char-count text-underline-mode text-line-through-mode text-overline-mode text-overline-type text-overline-width text-overline-color text-transform font-variant text-outline condition rsid officeooo
  text-rotation-scale text-combine-start-char text-combine-end-char char-shading-value color-lum-mod color-lum-off theme-color
  font-name-asian font-family-asian font-family-generic-asian font-pitch-asian font-style-name-asian font-charset-asian font-size-asian font-size-rel-asian font-weight-asian font-style-asian language-asian country-asian script-asian rfc-language-tag-asian
  font-name-complex font-family-complex font-family-generic-complex font-pitch-complex font-style-name-complex font-charset-complex font-size-complex font-size-rel-complex font-weight-complex font-style-complex language-complex country-complex script-complex rfc-language-tag-complex`, {
  /* Ausgeblendetes hat der Leser schon weggelassen */ display: unless(/^(none|true)$/, 'other', 'condition'), hyphenate: unless(/^false$/, 'charLook', 'hyphenation'), 'text-underline-style': unless(/^(none|solid)$/, 'charLook', 'underline'), 'text-underline-type': unless(/^(none|single)$/, 'charLook', 'underline'), 'text-underline-width': unless(/^(auto|normal)$/, 'charLook', 'underline'), 'text-underline-color': unless(/^font-color$/, 'charLook', 'underline'),
  'text-line-through-style': unless(/^(none|solid)$/, 'charLook', 'doubleStrike'), 'text-line-through-type': unless(/^(none|single)$/, 'charLook', 'doubleStrike'), 'text-line-through-width': unless(/^(auto|normal)$/, 'charLook', 'doubleStrike'), 'text-line-through-color': unless(/^font-color$/, 'charLook', 'doubleStrike'), 'text-line-through-text': unless(/^$/, 'charLook', 'doubleStrike'),
  'text-line-through-text-style': null, 'text-overline-style': unless(/^none$/, 'charLook', 'overline'), 'text-position': unless(/^((super|sub)(\s.*)?|0%.*)$/, 'charLook', 'charPosition'), 'letter-spacing': v => v === 'normal' ? null : amount('charLook', 'charSpacing')(v), 'text-scale': unless(/^100(\.0+)?%$/, 'charLook', 'charScale'),
  'text-emphasize': unless(/^none/, 'charLook', 'emphasis'), 'text-blinking': unless(/^false$/, 'charLook', 'animation'), 'text-rotation-angle': unless(/^0/, 'charLook', 'rotated'), 'text-combine': unless(/^none$/, 'charLook', 'asian'), 'text-shadow': unless(/^none$/, 'effects'), 'font-relief': unless(/^none$/, 'effects'), /* LibreOffice schreibt 0% zur automatischen Farbe dazu */ opacity: unless(/^(0|100)(\.0+)?%$/, 'effects'),
  border: unless(/^none$/, 'charLook', 'charBorder'), 'border-top': unless(/^none$/, 'charLook', 'charBorder'), 'border-right': unless(/^none$/, 'charLook', 'charBorder'), 'border-bottom': unless(/^none$/, 'charLook', 'charBorder'), 'border-left': unless(/^none$/, 'charLook', 'charBorder'), padding: null, 'padding-top': null, 'padding-right': null, 'padding-bottom': null, 'padding-left': null, shadow: unless(/^none$/, 'effects'),
})
export const charLosses = (notes: Notes, p: Props) => props(notes, CHARS, p, 'text')

// ---------------- Absätze ----------------
const SOLID = unless(/^(none|hidden)$/, 'paraLook', 'paraBorder')
const PARAS = rules<string>(`margin margin-top margin-bottom margin-left margin-right text-indent line-height line-height-at-least line-spacing contextual-spacing break-before break-after text-align auto-text-indent padding padding-top padding-right padding-bottom padding-left border border-top border-right border-bottom border-left join-border
  border-line-width border-line-width-top border-line-width-right border-line-width-bottom border-line-width-left justify-single-word punctuation-wrap text-autospace line-break font-independent-line-spacing hyphenation-ladder-count hyphenation-keep hyphenation-keep-type hyphenation-zone tab-stop-distance tab-stops drop-cap writing-mode-automatic snap-to-layout-grid
  number-lines line-number register-true background-transparency page-number orphans widows keep-with-next fill-color`, {
  'background-color': unless(/^transparent$/, 'paraLook', 'paraShade'), 'background-image': ['paraLook', 'paraShade'], fill: unless(/^none$/, 'paraLook', 'paraShade'), shadow: unless(/^none$/, 'paraLook', 'paraBorder'), 'keep-together': unless(/^auto$/, 'breakRules', 'keepLines'),
  'writing-mode': unless(/^(lr-tb|lr|page|tb-lr)$/, 'charLook', 'rtl'), 'text-align-last': unless(/^(start|left|auto)$/, 'paraLook', 'justify'), 'vertical-align': unless(/^(auto|baseline)$/, 'paraLook', 'vertical'),
})
/** Größe, Farbe und Abstände der Vorlagen in odtWrite.ts, in Zentimetern */
export const LOOK: Record<string, { size: number; before: number; after: number }> = { title: { size: 26, before: 0, after: .4 }, h1: { size: 20, before: .5, after: .2 }, h2: { size: 16, before: .4, after: .2 }, h3: { size: 13, before: .4, after: .2 }, h4: { size: 11, before: .4, after: .2 }, text: { size: 11, before: 0, after: .28 } }
/** kind: Schlüssel aus LOOK, sonst Zitat oder Linie; place: Absätze in Listen und Zellen haben eigene Abstände. indent: gelesene Stufen in Pixeln */
export function paraLosses(notes: Notes, p: Props, kind: string, place: 'list' | 'cell' | '', indent: number) {
  const g = (n: string) => p['paragraph.' + n], len = (n: string) => px(g(n)) ?? px(g('margin')) ?? 0
  props(notes, PARAS, p, 'paragraph')
  const own = LOOK[kind] ?? LOOK.text, after = kind !== 'text' && kind !== 'quote' ? own.after : kind === 'quote' ? own.after : place === 'cell' ? 0 : place === 'list' ? .1 : own.after
  if (kind === 'rule') { if (!/^0?\.5\d*pt solid #999999$/.test((g('border-bottom') ?? '').toLowerCase())) notes.add('paraLook', '#rule'); return }
  if (off(len('margin-top'), own.before * CM)) notes.add('spacing', '#before')
  if (off(len('margin-bottom'), after * CM)) notes.add('spacing', '#after')
  if (g('contextual-spacing') === 'true' && (len('margin-top') || len('margin-bottom'))) notes.add('spacing', '#sameStyle')
  const lh = g('line-height')
  if ((lh?.endsWith('%') ? Math.abs(parseFloat(lh) - 115) > 2 : true) || px(g('line-height-at-least')) || px(g('line-spacing'))) notes.add('spacing', '#line')
  if (off(len('margin-left'), kind === 'quote' ? CM : indent, 2)) notes.add('indent', place === 'list' ? '#listIndent' : '#left')
  if (off(len('margin-right'), 0, 2)) notes.add('indent', '#right')
  if (off(px(g('text-indent')), 0, 2) || g('auto-text-indent') === 'true') notes.add('indent', '#firstLine')
  if (g('keep-with-next') === 'always' && !/^(title|h\d)$/.test(kind)) notes.add('breakRules', '#keepNext')
  if ([g('orphans'), g('widows')].some(v => v !== undefined && Number(v) < 2)) notes.add('breakRules', '#widows')
  if (Number(g('page-number'))) notes.add('sectionLook', '#pageNumbers')
  for (const n of ['break-before', 'break-after']) { if (g(n) === 'column') notes.add('columnBreak'); else if (/^(even|odd)-page$/.test(g(n) ?? '')) notes.add('sectionLook', '#oddPage') }
  if (/^(start|left|center|end|right|justify)?$/.test(g('text-align') ?? '') === false) notes.add('paraLook', '#justify')
  if (kind === 'quote') { if (!/^1\.5\d*pt solid #bdbbb8$/.test((g('border-left') ?? '').toLowerCase()) || ['border', 'border-top', 'border-right', 'border-bottom'].some(n => g(n) && SOLID(g(n)))) notes.add('quotes') }
  else if (['border', 'border-top', 'border-right', 'border-bottom', 'border-left'].some(n => g(n) && SOLID(g(n)))) notes.add('paraLook', '#paraBorder')
}

// ---------------- Listen ----------------
/** l: Ebene der Listenvorlage, depth ab 0; multi: mit den Nummern der Ebenen darüber */
export function levelLosses(notes: Notes, l: E, depth: number, multi: boolean) {
  const a = l.a, pr = kids(l, 'list-level-properties')[0], at = kids(pr, 'list-level-label-alignment')[0], look = kids(l, 'text-properties')[0]
  if (l.n !== 'list-level-style-number') { if (l.n !== 'list-level-style-bullet' || !sameBullet(a['text:bullet-char'] ?? '', depth) || a['style:num-prefix'] || a['style:num-suffix']) notes.add('bullets') }
  else if (a['style:num-format'] && (a['style:num-format'] !== '1' || a['style:num-prefix'] || a['style:num-suffix'] !== '.' || !multi && Number(a['text:display-levels'] ?? 1) > 1)) notes.add('numberFormat')
  const left = at ? px(at.a['fo:margin-left']) : (px(pr?.a['text:space-before']) ?? 0) + (px(pr?.a['text:min-label-width']) ?? 0), first = at ? px(at.a['fo:text-indent']) : -(px(pr?.a['text:min-label-width']) ?? 0)
  if (off(left, .9 * (depth + 1) * CM, 2) || off(first, -.6 * CM, 2)) notes.add('indent', '#listIndent')
  if (at && at.a['text:label-followed-by'] !== 'listtab' || /^(center|end|right)$/.test(pr?.a['fo:text-align'] ?? '')) notes.add('other', '#numberLook')
  if (look && l.n === 'list-level-style-number' && ['fo:color', 'fo:font-weight', 'fo:font-style', 'fo:font-size'].some(n => look.a[n] && !/^(normal|#000000)$/.test(look.a[n]))) notes.add('other', '#numberLook')
}

// ---------------- Tabellen ----------------
const TABLE = rules<string>('width rel-width margin margin-left margin-right margin-top margin-bottom border-model page-number break-before break-after background-transparency', {
  align: unless(/^margins$/, 'tableLook', 'tableAlign'), 'background-color': unless(/^transparent$/, 'tableLook', 'tableShade'), 'background-image': ['tableLook', 'tableShade'], shadow: unless(/^none$/, 'tableLook', 'borderLook'), 'may-break-between-rows': unless(/^true$/, 'breakRules', 'keepLines'), 'keep-with-next': unless(/^auto$/, 'breakRules', 'keepNext'),
  'writing-mode': unless(/^(lr-tb|lr|page)$/, 'charLook', 'rtl'), display: unless(/^true$/, 'hidden'),
})
const COLUMN = rules<string>('column-width rel-column-width use-optimal-column-width break-before break-after')
const ROW = rules<string>('use-optimal-row-height keep-together break-before break-after', { 'row-height': amount('tableLook', 'rowHeight'), 'min-row-height': amount('tableLook', 'rowHeight'), 'background-color': unless(/^transparent$/, 'tableLook', 'tableShade'), 'background-image': ['tableLook', 'tableShade'] })
const CELL = rules<string>(`padding padding-top padding-right padding-bottom padding-left border border-top border-right border-bottom border-left border-line-width border-line-width-top border-line-width-right border-line-width-bottom border-line-width-left background-color background-transparency text-align-source repeat-content print-content
  decimal-places direction rotation-align shrink-to-fit glyph-orientation-vertical diagonal-tl-br-widths diagonal-bl-tr-widths`, {
  'background-image': ['tableLook', 'cellShade'], 'vertical-align': unless(/^(|automatic|top)$/, 'tableLook', 'cellAlign'), 'writing-mode': unless(/^(lr-tb|lr|page)$/, 'other', 'textDirection'), 'rotation-angle': unless(/^0/, 'other', 'textDirection'), 'wrap-option': unless(/^wrap$/, 'tableLook', 'cellWrap'), shadow: unless(/^none$/, 'tableLook', 'borderLook'),
  'diagonal-tl-br': unless(/^none$/, 'tableLook', 'borderLook'), 'diagonal-bl-tr': unless(/^none$/, 'tableLook', 'borderLook'), 'cell-protect': unless(/^none$/, 'protection', 'parts'),
})
export function tablePartLosses(notes: Notes, part: 'table' | 'table-column' | 'table-row', p: Props) {
  props(notes, part === 'table' ? TABLE : part === 'table-column' ? COLUMN : ROW, p, part)
  if (part !== 'table') return
  const m = (n: string) => px(p[`table.margin-${n}`]) ?? px(p['table.margin']) ?? 0
  if (off(m('left'), 0, 4) || off(m('right'), 0, 4)) notes.add('tableLook', '#tableIndent')
  if (off(m('top'), 0) || off(m('bottom'), 0)) notes.add('tableLook', '#tableSpace')
}
/** Liefert, ob die Zelle Rahmen hat */
export function cellLosses(notes: Notes, p: Props): boolean {
  props(notes, CELL, p, 'table-cell')
  const side = (n: string) => ['top', 'right', 'bottom', 'left'].map(s => p[`table-cell.${n}-${s}`] ?? p['table-cell.' + n]), lines = side('border').map(b => b && !/^(none|hidden)$/.test(b) ? b.toLowerCase() : '')
  if (side('padding').some(v => off(px(v), .1 * CM))) notes.add('tableLook', '#cellPadding')
  if (lines.some(Boolean) && lines.some(b => !/^0?\.5\d*pt solid #bdbbb8$/.test(b))) notes.add('tableLook', '#borderLook')
  return lines.some(Boolean)
}
const TABLE_KIDS = rules<E>('table-column table-columns table-row table-rows table-row-group table-column-group table-header-rows table-header-columns table-cell covered-table-cell soft-page-break', { title: ['tableLook', 'tableAlt'], desc: ['tableLook', 'tableAlt'], 'table-source': ['objects'], shapes: ['objects'], forms: x => kids(x).length ? ['controls', 'formField'] : null })
/** Aufbau der Tabelle: Formeln, Schutz, Beschreibung */
export function tableKidLosses(notes: Notes, e: E) {
  for (const x of kids(e)) {
    const r = TABLE_KIDS.get(x.n)
    if (r === undefined) notes.add('other', '?' + x.n); else tell(notes, typeof r === 'function' ? r(x) : r)
    if (x.a['table:formula']) notes.add('other', '#formula')
    if (x.a['table:protected'] === 'true') notes.add('protection', '#parts')
    if (/^(collapse|filter)$/.test(x.a['table:visibility'] ?? '')) notes.add('tableLook', '#rowHidden')
    if (/^table-(columns|rows|row-group|column-group|header-rows|header-columns|row)$/.test(x.n)) tableKidLosses(notes, x)
  }
}

// ---------------- Rahmen und Bilder ----------------
/** Inhalt eines Rahmens. Bild, Textfeld und Objekt übernimmt oder meldet der Leser. */
const FRAME = rules<E>('image text-box object object-ole title desc glue-point contour-polygon contour-path', {
  table: ['objects', 'frameTable'], plugin: ['objects'], applet: ['objects'], 'floating-frame': ['objects'], qrcode: ['objects'], signatureline: ['signature'], 'image-map': ['imageLook', 'link'], 'event-listeners': ['other', 'events'],
})
export function frameLosses(notes: Notes, x: E) {
  for (const y of kids(x)) { const r = FRAME.get(y.n); if (r === undefined) notes.add('other', '?' + y.n); else tell(notes, typeof r === 'function' ? r(y) : r) }
}
const NONE = /^(none|0(\.0+)?(%|cm|mm|in|pt)?)$/
/** Rahmen, Zuschnitt, Farben, Spiegelung, Abstände und Lage in der Zeile stehen unten. Was nur für Formen, Textfelder und Objekte gilt, steht auch in den Vorgaben für Bilder. */
const GRAPHIC = rules<string>(`clip mirror luminance contrast red green blue gamma color-mode color-inversion image-opacity shadow border border-top border-right border-bottom border-left border-line-width border-line-width-top border-line-width-right border-line-width-bottom border-line-width-left padding padding-top padding-right padding-bottom padding-left
  margin margin-left margin-right margin-top margin-bottom vertical-pos vertical-rel horizontal-pos horizontal-rel x y wrap number-wrapped-paragraphs wrap-contour wrap-contour-mode wrap-dynamic-threshold wrap-influence-on-position run-through flow-with-text allow-overlap anchor-type anchor-page-number width height min-width min-height max-width max-height rel-width rel-height rel-width-rel rel-height-rel
  protect editable print-content writing-mode wrap-option background-transparency fill-color fill-image-ref-point secondary-fill-color opacity-name shadow-offset-x shadow-offset-y shadow-color shadow-opacity shadow-blur auto-grow-height auto-grow-width fit-to-size shrink-to-fit textarea-horizontal-align textarea-vertical-align tab-stop-distance
  stroke-color stroke-width stroke-linejoin stroke-linecap stroke-opacity start-line-spacing-horizontal start-line-spacing-vertical end-line-spacing-horizontal end-line-spacing-vertical fill-use-slide-background decorative visible-area-left visible-area-top visible-area-width visible-area-height draw-aspect ole-draw-aspect`, {
  fill: unless(/^none$/, 'imageLook', 'backing'), 'background-color': unless(/^transparent$/, 'imageLook', 'backing'), 'background-image': ['imageLook', 'backing'], stroke: unless(/^none$/, 'imageLook', 'frame'), 'rotation-angle': amount('imageEdit'), opacity: unless(/^100(\.0+)?%$/, 'imageLook', 'colors'), visible: unless(/^true$/, 'other', 'hiddenImage'), display: unless(/^(always|true)$/, 'other', 'hiddenImage'),
})
export function pictureLosses(notes: Notes, x: E, p: Props) {
  props(notes, GRAPHIC, p, 'graphic')
  const g = (n: string) => p['graphic.' + n], len = (n: string) => px(g(n)) ?? px(g('margin')) ?? 0, set = (n: string, ok = NONE) => g(n) !== undefined && !ok.test(g(n))
  if (['border', 'border-top', 'border-right', 'border-bottom', 'border-left'].some(n => set(n)) || kids(x).some(y => y.n.startsWith('contour-'))) notes.add('imageLook', '#frame')
  if (set('shadow') && g('shadow') !== 'hidden') notes.add('imageLook', '#effect')
  if (['luminance', 'contrast', 'red', 'green', 'blue'].some(n => set(n)) || set('gamma', /^(1(\.0+)?|100(\.0+)?%)$/) || set('color-mode', /^standard$/) || set('color-inversion', /^false$/) || set('image-opacity', /^100(\.0+)?%$/)) notes.add('imageLook', '#colors')
  if (set('mirror')) notes.add('imageEdit', '#flipped')
  if (g('clip') && (g('clip').match(/[\d.]+/g) ?? []).some(v => Number(v) > .005) || x.a['draw:transform']) notes.add('imageEdit')
  if (kids(x, 'image').length > 1) notes.add('imageLook', '#vector')
  if (x.a['loext:decorative'] === 'true') notes.add('imageLook', '#decorative')
  // Frei angeordnete Bilder meldet der Leser als solche
  if (!/^(as-char)?$/.test(x.a['text:anchor-type'] ?? '')) return
  if (['left', 'right', 'top', 'bottom'].some(n => off(len('margin-' + n), 0, 2))) notes.add('imageLook', '#distance')
  // Ein Bild steht auf der Grundlinie: oben an ihr ausgerichtet oder um seine Höhe darüber
  const y = px(x.a['svg:y']), at = g('vertical-pos') ?? 'top'
  if (!/^(baseline)?$/.test(g('vertical-rel') ?? '') || (at === 'from-top' ? y !== undefined && off(y, -(px(x.a['svg:height']) ?? 0), 2) : at !== 'top')) notes.add('imageLook', '#inlinePlace')
}

// ---------------- Seite ----------------
const PAGE = rules<string>('page-width page-height margin margin-top margin-right margin-bottom margin-left print-orientation print-page-order footnote-max-height padding padding-top padding-right padding-bottom padding-left border-line-width paper-tray-name register-truth-ref-style-name print scale-to scale-to-pages table-centering fill-color fill-image-ref-point rtl-gutter book-fold background-size footnote-sep columns num-letter-sync', {
  'num-format': unless(/^1?$/, 'sectionLook', 'pageNumbers'), 'num-prefix': unless(/^$/, 'sectionLook', 'pageNumbers'), 'num-suffix': unless(/^$/, 'sectionLook', 'pageNumbers'), 'first-page-number': unless(/^(continue|1)$/, 'sectionLook', 'pageNumbers'), 'writing-mode': unless(/^(lr-tb|lr|page)$/, 'other', 'textDirection'), 'background-color': unless(/^transparent$/, 'sectionLook', 'pageColor'),
  'background-image': ['sectionLook', 'pageColor'], fill: unless(/^none$/, 'sectionLook', 'pageColor'), 'margin-gutter': amount('sectionLook', 'gutter'), shadow: unless(/^none$/, 'sectionLook', 'pageBorders'), ...Object.fromEntries(['border', 'border-top', 'border-right', 'border-bottom', 'border-left'].map(n => [n, unless(/^none$/, 'sectionLook', 'pageBorders')])),
})
/** layout: page-layout der Datei; bands: Es gibt eine Kopf- oder Fußzeile */
export function layoutLosses(notes: Notes, layout: E, bands: { head: boolean; foot: boolean }
) {
  const pr = kids(layout, 'page-layout-properties')[0], p = Object.fromEntries(Object.entries(pr?.a ?? {}).map(([k, v]) => ['page.' + k.slice(k.indexOf(':') + 1), v]))
  // Mit einem Raster stehen immer auch seine Maße da
  if (!/^(none)?$/.test(p['page.layout-grid-mode'] ?? '')) notes.add('sectionLook', '#docGrid')
  props(notes, PAGE, Object.fromEntries(Object.entries(p).filter(([k]) => !k.startsWith('page.layout-grid-'))), 'page')
  if (
    Number(kids(pr, 'columns')[0]?.a['fo:column-count']) > 1) notes.add('page')
  if (kids(pr, 'background-image').some(x => Object.keys(x.a).length)) notes.add('sectionLook', '#pageColor')
  if (/^(mirrored|left|right)$/.test(layout.a['style:page-usage'] ?? '')) notes.add('sectionLook', '#mirrorMargins')
  for (const [has, n] of [[bands.head, 'header-style'], [bands.foot, 'footer-style']] as const) {
    const a = kids(kids(layout, n)[0], 'header-footer-properties')[0]?.a ?? {}
    if (has && ['fo:min-height', 'svg:height', 'fo:margin-top', 'fo:margin-bottom', 'fo:margin-left', 'fo:margin-right'].some(k => px(a[k]))) notes.add('sectionLook', '#bandDistance')
    if (has && (a['fo:border'] ?? 'none') !== 'none' || has && (a['fo:background-color'] ?? 'transparent') !== 'transparent') notes.add('bandLook')
  }
}

// ---------------- Teile der Datei ----------------
const PARTS = /^(mimetype|content\.xml|styles\.xml|meta\.xml|settings\.xml|manifest\.rdf|layout-cache|meta-inf\/manifest\.xml|(thumbnails|configurations2|pictures|media|objectreplacements|object[^/]*|basic|scripts|dialogs)(\/.*)?|.*\/)$/
export function partLosses(notes: Notes, names: string[], meta: E | undefined, settings: E | undefined) {
  for (const n of names) {
    if (/^meta-inf\/.*signatures.*\.xml$/.test(n)) notes.add('signature')
    else if (/^fonts\//.test(n)) { if (!n.endsWith('/')) notes.add('other', '#embeddedFonts') } else if (!PARTS.test(n)) notes.add('other', '?' + n)
  }
  const words = (e: E): string => e.k.map(x => typeof x === 'string' ? x : words(x)).join('')
  for (const x of kids(kids(meta, 'meta')[0])) if (words(x).trim()) {
    if (/^(title|subject|description)$/.test(x.n)) notes.add('properties', '#' + x.n); else if (/^keywords?$/.test(x.n)) notes.add('properties', '#keywords'); else if (x.n === 'user-defined') notes.add('properties', '#custom')
  }
  const items = (e: E | undefined): E[] => kids(e).flatMap(x => x.n === 'config-item' ? [x] : items(x))
  for (const x of items(settings)) {
    const n = x.a['config:name'], v = words(x).trim()
    if (/^(LoadReadonly|ProtectForm|ProtectBookmarks|ProtectFields)$/.test(n) && v === 'true') notes.add('protection', n === 'LoadReadonly' ? '#readOnly' : '#parts')
    else if (n === 'CurrentDatabaseDataSource' && v) notes.add('mergeSource')
  }
}
/** Angaben für das ganze Dokument aus styles.xml */
export function documentLosses(notes: Notes, styles: E | undefined, footnotes: boolean) {
  const all = kids(kids(styles, 'styles')[0])
  if (all.some(x => x.n === 'linenumbering-configuration' && x.a['text:number-lines'] !== 'false')) notes.add('sectionLook', '#lineNumbers')
  const f = all.find(x => x.n === 'notes-configuration' && x.a['text:note-class'] === 'footnote')?.a
  if (footnotes && f && ((f['style:num-format'] ?? '1') !== '1' || Number(f['text:start-value'] ?? 0) > 0 || f['style:num-prefix'] || f['style:num-suffix'] || (f['text:start-numbering-at'] ?? 'document') !== 'document' || (f['text:footnotes-position'] ?? 'page') !== 'page')) notes.add('noteFormat')
}
/** Formatvorlagen, die es auch in dmOffice gibt oder deren Aussehen ohnehin geprüft wird; Namen wie in der Datei */
export const OWN_STYLE = /^(Standard|Default Paragraph Style|Title|Heading( \d+)?|Text body|Quotations?|Quote|List( .*)?|Numbering \d.*|Table (Contents|Heading)|Index( .*)?|Contents (\d+|Heading)|Header( .*)?|Footer( .*)?|Header and Footer|Footnote( .*)?|Endnote( .*)?|Horizontal Line|Internet [Ll]ink|Visited Internet Link|Page Number|Bullet Symbols|Numbering Symbols|Frame contents|Graphics|dmOffice( .*)?)$/
