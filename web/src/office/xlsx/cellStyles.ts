// [feature:tableformat]
// Zellvorlagen in styles.xml: lesen, welche eine Zelle hat, und benutzte wieder schreiben
import { stylesOf } from '../cellStyles.ts'
import type { Style, Table } from '../table.ts'
import { attr, escAttr, unescapeX } from './xml.ts'

/** Namen in der Datei, nach der Nummer; Excel zeigt sie in der Sprache des Rechners */
const NAMES: Record<number, string> = { 3: 'Comma', 4: 'Currency', 5: 'Percent', 6: 'Comma [0]', 7: 'Currency [0]', 10: 'Note', 11: 'Warning Text', 15: 'Title', 16: 'Heading 1', 17: 'Heading 2', 18: 'Heading 3', 19: 'Heading 4', 20: 'Input', 21: 'Output', 22: 'Calculation', 23: 'Check Cell', 24: 'Linked Cell', 25: 'Total', 26: 'Good', 27: 'Bad', 28: 'Neutral', 53: 'Explanatory Text' }
for (let n = 1; n <= 6; n++) for (let j = 0; j < 4; j++) NAMES[29 + 4 * (n - 1) + j] = j ? `${20 * j}% - Accent${n}` : `Accent${n}`

/** Sammelt <cellStyle>; of: Vorlage zu xfId, undefined für „Standard“ und Link */
export class CellStyleReader {
  private readonly list = new Map<number, { id: number | string; own: boolean }>()
  open(a: string) {
    const xf = Number(attr(a, 'xfId') ?? 0), id = attr(a, 'builtinId'), n = id === undefined ? NaN : Number(id), name = unescapeX(attr(a, 'name') ?? '')
    if (id !== undefined ? n in NAMES : name && name.length <= 255 && !/[\r\n]/.test(name)) this.list.set(xf, id !== undefined ? { id: n, own: false } : { id: name, own: true })
  }
  of(xf: number): number | string | undefined { return this.list.get(xf)?.id }
  /** Eigene Vorlagen mit ihrem Format. looks: Formate nach xfId */
  own(looks: Style[]): Record<string, Style> | undefined {
    const l = [...this.list].flatMap(([xf, x]) => x.own && looks[xf] ? [[String(x.id), looks[xf]] as const] : [])
    return l.length ? Object.fromEntries(l) : undefined
  }
}
/** Benutzte und alle eigenen Vorlagen beim Schreiben. Platz 0 ist „Standard“, Platz 1 gehört dem Link */
export class CellStyleWriter {
  private readonly at = new Map<number | string, number>()
  private readonly all: Map<number | string, { g: string; s: Style }>
  private readonly own: string[]
  constructor(t: Table) { this.own = Object.keys(t.keep?.cs ?? {}); this.all = new Map(stylesOf(t).map(x => [x.id, x])) }
  index(id: number | string | undefined): number {
    if (!id || !this.all.has(id)) return 0
    let i = this.at.get(id)
    if (i === undefined) this.at.set(id, i = this.at.size + 2)
    return i
  }
  /** Eigene Vorlagen bleiben in der Mappe, auch wenn gerade keine Zelle sie verwendet */
  keepOwn() { for (const id of this.own) this.index(id) }
  get used() { return this.at.size > 0 }
  /** Akzentfarben gehören zum Design */
  get themed() { return [...this.at.keys()].some(k => typeof k === 'number' && (k >= 29 && k <= 52 || k >= 15 && k <= 19 || k === 25)) }
  /** xf: fertiges Format als <xf … /> für Angaben einer Zelle */
  xfs(xf: (s: Style) => string): string[] {
    return [...this.at.keys()].map(id => {
      const { g, s } = this.all.get(id)!, off = [['Z', 'NumberFormat'], ['S', 'Font'], ['F', 'Fill'], ['R', 'Border'], ['A', 'Alignment']].filter(([k]) => !g.includes(k)).map(([, n]) => ` apply${n}="0"`).join('')
      return xf(s).replace(/ (?:xfId|apply\w+)="\d+"/g, '').replace(/^<xf([^>]*?)(\/?)>/, (_, a, end) => `<xf${a}${off}${g.includes('A') ? '' : ' applyProtection="0"'}${end}>`)
    })
  }
  names(): string[] { return [...this.at].map(([id, i]) => typeof id === 'number' ? `<cellStyle name="${escAttr(NAMES[id])}" xfId="${i}" builtinId="${id}"/>` : `<cellStyle name="${escAttr(id)}" xfId="${i}"/>`) }
}
// [/feature:tableformat]
