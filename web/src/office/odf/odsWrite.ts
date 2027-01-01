// Tabelle als OpenDocument-Datei (.ods) speichern. Werte, Formeln und Aussehen gehen mit; was .ods noch nicht aufnimmt, steht in den Meldungen.
import { compute, detailOf } from '../compute.ts'
import { colName, isError, keyOf, parseKey, serialDate, type Value } from '../formula.ts'
import { hiddenRows } from '../rows.ts'
import { hiddenSet } from '../hide.ts'
import { type Pic, picture, toBytes } from '../images.ts'
import { type Cell, MAX_COLS, MAX_ROWS, type NumberFormat, plainValue, show, type Style, type Table, type Values } from '../table.ts'
import { type Note, Notes } from '../xlsx/notes.ts'
import { findName } from '../names.ts'
import { type Target, whyNot, writeFormula } from '../xlsx/formulas.ts'
import { esc, escAttr } from '../xlsx/xml.ts'
import { excelToOdf } from './formula.ts'
import { makeOdfZip, ODS_MIME } from './zip.ts'
import { num } from './xml.ts'
import { bakeTables } from '../tableLook.ts' // [feature:tableformat]
// [feature:cellformat]
import { cellFormats, isClock, isDay, isPct, type Line } from '../table.ts'
import { codeToOdf } from './numberStyle.ts'
// [/feature:cellformat]

const COL_W = 96, ROW_H = 24
const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:of="urn:oasis:names:tc:opendocument:xmlns:of:1.2" xmlns:calcext="urn:org:documentfoundation:names:experimental:calc:xmlns:calcext:1.0" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0" xmlns:css3t="http://www.w3.org/TR/css3-text/"'
const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n'
const SYMBOL: Record<string, string> = { EUR: '€', USD: '$', GBP: '£', JPY: '¥', CHF: 'CHF' }
const low = (s: string) => s.toLowerCase()
/** .ods kennt den 29.02.1900 aus Excel nicht: Dieser Tag steht als Zahl mit Datumsformat da, sonst wäre er nach dem Lesen der 28. */
const noDay = (n: number) => Math.floor(n) === 60
const serial = (n: number) => { const d = serialDate(Math.floor(n)), p = (x: number, l = 2) => String(x).padStart(l, '0'), f = n - Math.floor(n), secs = Math.round(f * 86400), t = `T${p(Math.floor(secs / 3600) % 24)}:${p(Math.floor(secs / 60) % 60)}:${p(secs % 60)}`; return `${p(d.getUTCFullYear(), 4)}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}${secs ? t : ''}` }

// [feature:cellformat]
const LINE: Record<Line, string> = { 1: '0.74pt solid', 2: '2.5pt solid', 3: '1.76pt solid', 4: '0.74pt dashed', 5: '0.74pt dotted', 6: '1.76pt double', 7: '0.06pt solid', 8: '1.76pt dashed', 9: '0.74pt dash-dot', 10: '1.76pt dash-dot', 11: '0.74pt dash-dot-dot', 12: '1.76pt dash-dot-dot', 13: '1.76pt dash-dot' }
const span = (v: number) => { const ms = Math.round(v * 86400000), s = Math.floor(ms / 1000); return `PT${String(Math.floor(s / 3600)).padStart(2, '0')}H${String(Math.floor(s / 60) % 60).padStart(2, '0')}M${String(s % 60).padStart(2, '0')}${ms % 1000 ? '.' + String(ms % 1000).padStart(3, '0') : ''}S` }
// [/feature:cellformat]
/** Sammelt Vorlagen: je Aussehen eine, in der Reihenfolge des ersten Gebrauchs */
class Registry {
  readonly cells = new Map<string, string>(); readonly datas = new Map<string, string>(); readonly cols = new Map<string, string>(); readonly rows = new Map<string, string>(); readonly fonts = new Set<string>()
  readonly lang: 'de' | 'en'
  constructor(lang: 'de' | 'en') { this.lang = lang }
  /** Aussehen, das sich hier nicht ausdrücken lässt */
  readonly lost = new Set<string>() // [feature:cellformat]
  private data(nf: NumberFormat | undefined): string | undefined {
    if (!nf) return undefined
    const key = JSON.stringify(nf)
    const n = this.datas.get(key + '#id')
    if (n) return n
    const id = `N${this.datas.size + 1}`, loc = this.lang === 'de' ? 'number:language="de" number:country="DE"' : 'number:language="en" number:country="US"', d = nf.d ?? (nf.k === 'pct' ? 0 : 2)
    const digits = `<number:number number:decimal-places="${d}" number:min-decimal-places="${d}" number:min-integer-digits="1"${nf.k === 'num' || nf.k === 'cur' ? ' number:grouping="true"' : ''}/>`
    let xml: string
    switch (nf.k) {
      case 'num': xml = `<number:number-style style:name="${id}" ${loc}>${digits}</number:number-style>`; break
      case 'pct': xml = `<number:percentage-style style:name="${id}" ${loc}>${digits}<number:text>%</number:text></number:percentage-style>`; break
      case 'cur': { const code = nf.cur ?? 'EUR', sym = esc(SYMBOL[code] ?? code), before = code === 'USD' || code === 'GBP' || code === 'JPY'; xml = `<number:currency-style style:name="${id}" ${loc}>${before ? `<number:currency-symbol>${sym}</number:currency-symbol>${digits}` : `${digits}<number:text> </number:text><number:currency-symbol>${sym}</number:currency-symbol>`}</number:currency-style>`; break }
      case 'date': xml = this.lang === 'de'
        ? `<number:date-style style:name="${id}" ${loc}><number:day number:style="long"/><number:text>.</number:text><number:month number:style="long"/><number:text>.</number:text><number:year number:style="long"/></number:date-style>`
        : `<number:date-style style:name="${id}" ${loc}><number:day number:style="long"/><number:text>/</number:text><number:month number:style="long"/><number:text>/</number:text><number:year number:style="long"/></number:date-style>`; break
      case 'text': xml = `<number:text-style style:name="${id}" ${loc}><number:text-content/></number:text-style>`; break
      // [feature:cellformat]
      case 'code': { const x = codeToOdf(nf.code!, id, loc, this.lang); if (!x) { this.lost.add(key); return undefined } xml = x; break }
      // [/feature:cellformat]
      default: return undefined
    }
    this.datas.set(key, xml); this.datas.set(key + '#id', id)
    return id
  }
  cell(s: Style | undefined): string {
    if (!s || !Object.keys(s).length) return 'Default'
    const key = JSON.stringify(s)
    let n = this.cells.get(key)
    if (n) return n
    n = `ce${this.cells.size + 1}`
    // Excel zählt Regeln nach dem Namen der Vorlage auf
    const data = this.data(s.nf), 
      // [feature:cellformat]
      line = (l: Line | undefined, c?: string) => cellFormats.on ? `${LINE[l ?? 1]} ${c ?? '#000000'}` : l === 2 ? '2.25pt solid #000000' : '0.74pt solid #000000'
      // [feature:cellformat:else]
      // line = (l: number | undefined) => l === 2 ? '2.25pt solid #000000' : '0.74pt solid #000000'
      // [/feature:cellformat]
    const cell = [
      s.bg ? `fo:background-color="${s.bg}"` : '', s.wrap ? 'fo:wrap-option="wrap"' : '', s.fit ? 'style:shrink-to-fit="true"' : '', s.va ? `style:vertical-align="${s.va}"` : '',
      s.rot && s.rot !== 255 ? `style:rotation-angle="${s.rot < 0 ? 360 + s.rot : s.rot}" style:rotation-align="none"` : '',
      // [feature:cellformat]
      ...(['bt', 'br', 'bb', 'bl'] as const).filter(k => s[k]).map(k => `fo:border-${{ bt: 'top', br: 'right', bb: 'bottom', bl: 'left' }[k]}="${line(s[k], s[`${k}c`])}"`),
      // [feature:cellformat:else]
      // ...(['bt', 'br', 'bb', 'bl'] as const).filter(k => s[k]).map(k => `fo:border-${{ bt: 'top', br: 'right', bb: 'bottom', bl: 'left' }[k]}="${line(s[k])}"`),
      // [/feature:cellformat]
      ...([['dd', 'tl-br'], ['du', 'bl-tr']] as const).filter(([k]) => s[k]).map(([k, to]) => `style:diagonal-${to}="${line(s[k], s.dc)}"`), // [feature:cellformat]
    ].filter(Boolean).join(' ')
    // [feature:cellformat]
    const al = s.al === 'dist' ? 'justify' : s.al
    // [feature:cellformat:else]
    // const al = s.al
    // [/feature:cellformat]
    const para = [
      al ? `fo:text-align="${al}"` : '',
      s.al === 'dist' ? 'css3t:text-justify="distribute"' : '', // [feature:cellformat]
      s.ind ? `fo:margin-left="${s.ind * 10}pt"` : ''].filter(Boolean).join(' ')
    if (s.ff) this.fonts.add(s.ff)
    const text = [
      s.u && s.ud ? 'style:text-underline-type="double"' : '', s.vp ? `style:text-position="${s.vp === 'sup' ? 'super' : 'sub'} 58%"` : '', // [feature:cellformat]
      s.b ? 'fo:font-weight="bold"' : '', s.i ? 'fo:font-style="italic"' : '', s.u ? 'style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"' : '', s.st ? 'style:text-line-through-style="solid"' : '', s.ff ? `style:font-name="${escAttr(s.ff)}"` : '', s.fs ? `fo:font-size="${num(s.fs)}pt"` : '', s.c ? `fo:color="${s.c}"` : '',
    ].filter(Boolean).join(' ')
    this.cells.set(key, n); this.cells.set(key + '#xml', `<style:style style:name="${n}" style:family="table-cell" style:parent-style-name="Default"${data ? ` style:data-style-name="${data}"` : ''}>${cell ? `<style:table-cell-properties ${cell}/>` : ''}${para ? `<style:paragraph-properties ${para}/>` : ''}${text ? `<style:text-properties ${text}/>` : ''}</style:style>`)
    return n
  }
  col(w: number): string { const k = String(w); let n = this.cols.get(k); if (!n) this.cols.set(k, n = `co${this.cols.size + 1}`); return n }
  row(h: number | undefined): string { const k = String(h ?? 0); let n = this.rows.get(k); if (!n) this.rows.set(k, n = `ro${this.rows.size + 1}`); return n }
  xml(): string {
    const out: string[] = []
    for (const [k, v] of this.datas) if (!k.endsWith('#id')) out.push(v)
    for (const [k, v] of this.cells) if (k.endsWith('#xml')) out.push(v)
    for (const [k, n] of this.cols) out.push(`<style:style style:name="${n}" style:family="table-column"><style:table-column-properties fo:break-before="auto" style:column-width="${num(Number(k) / 96)}in"/></style:style>`)
    // Eine Höhe steht auch bei angepassten Zeilen: Ohne sie sind sie in Excel nicht zu sehen. Beim Öffnen passt Excel sie an den Inhalt an
    for (const [k, n] of this.rows) out.push(`<style:style style:name="${n}" style:family="table-row"><style:table-row-properties fo:break-before="auto" ${k === '0' ? `style:row-height="${num(ROW_H / 96)}in" style:use-optimal-row-height="true"` : `style:row-height="${num(Number(k) / 96)}in" style:use-optimal-row-height="false"`}/></style:style>`)
    out.push('<style:style style:name="ta1" style:family="table" style:master-page-name="Default"><style:table-properties table:display="true" style:writing-mode="lr-tb"/></style:style>', '<style:style style:name="ta2" style:family="table"><style:table-properties table:display="false" style:writing-mode="lr-tb"/></style:style>')
    return out.join('')
  }
}

const target = (names: Set<string>): Target => ({ sheet: n => names.has(low(n)), name: () => null, table: () => null, column: () => null, cells: () => null })

export async function writeOds(table: Table, results: Values = compute(table)): Promise<{ data: Uint8Array; notes: Note[] }> {
  table = bakeTables(table, hiddenRows(table, results)) // [feature:tableformat]
  const lang = table.lang ?? 'de', reg = new Registry(lang), notes = new Notes(), detail = detailOf(results), hidden = hiddenRows(table, results)
  const names = new Set(table.sheets.map(s => low(s.name))), env = target(names)
  const files: [string, string | Uint8Array][] = [], pictures = new Map<string, string>()
  if (Object.keys(table.names ?? {}).length) notes.add('odfNames')
  const sheetsXml: string[] = [], settings: string[] = [], dbs: string[] = []
  let first = 0
  for (const [n, s] of table.sheets.entries()) {
    if (!first && !s.state) first = n
    if (Object.keys(s.checks ?? {}).length || Object.keys(s.conds ?? {}).length) notes.add('odfRules', s.name)
    const spills = detail?.spill[s.id], over = detail?.over[s.id], values = results[s.id] ?? new Map<string, Value>()
    // Zeilen mit Inhalt, Höhe oder ausgeblendet
    const rows = new Map<number, { col: number; k: string }[]>(), offRow = hiddenSet(s.hidden?.row), filtered = hidden[s.id] ?? new Set<number>()
    const cover = new Set<string>(), spans = new Map<string, [number, number]>()
    for (const [k, [h, w]] of Object.entries(s.merges ?? {})) { const p = parseKey(k); spans.set(k, [h, w]); for (let r = p.row; r < p.row + h; r++) for (let c = p.col; c < p.col + w; c++) if (r !== p.row || c !== p.col) cover.add(keyOf(r, c)) }
    for (const k of new Set([...Object.keys(s.cells), ...over?.keys() ?? [], ...spans.keys(), ...cover,
    ])) { const p = parseKey(k), r = rows.get(p.row); if (r) r.push({ col: p.col, k }); else rows.set(p.row, [{ col: p.col, k }]) }
    for (const k of Object.keys(s.rows ?? {})) if (!rows.has(Number(k))) rows.set(Number(k), [])
    const pics = Object.values(s.images ?? {})
    const maxRow = Math.max(-1, ...rows.keys()), lastCol = Math.max(-1, ...[...rows.values()].flat().map(x => x.col), ...Object.keys(s.cols ?? {}).map(Number), ...(s.hidden?.col ?? []).map(([, b]) => Math.min(b, MAX_COLS - 1)).filter(b => b < MAX_COLS - 1))
    const offCol = hiddenSet(s.hidden?.col)
    const cols: string[] = []
    for (let i = 0, last = ''; i <= lastCol; i++) {
      const key = `${s.cols?.[i] ?? COL_W}|${offCol.has(i)}`
      if (key === last) { const x = cols.pop()!; const m = /table:number-columns-repeated="(\d+)"/.exec(x); cols.push(m ? x.replace(m[0], `table:number-columns-repeated="${Number(m[1]) + 1}"`) : x.replace('<table:table-column ', '<table:table-column table:number-columns-repeated="2" ')) }
      else cols.push(`<table:table-column table:style-name="${reg.col(s.cols?.[i] ?? COL_W)}"${offCol.has(i) ? ' table:visibility="collapse"' : ''} table:default-cell-style-name="Default"/>`)
      last = key
    }
    if (!cols.length) cols.push(`<table:table-column table:style-name="${reg.col(COL_W)}" table:default-cell-style-name="Default"/>`)
    const colX = (i: number) => { let t = 0; for (let k = 0; k < i; k++) t += offCol.has(k) ? 0 : s.cols?.[k] ?? COL_W; return t }
    const rowY = (i: number) => { let t = 0; for (let k = 0; k < i; k++) t += offRow.has(k) || filtered.has(k) ? 0 : s.rows?.[k] ?? ROW_H; return t }
    const out: string[] = []
    const rowTag = (r: number, rep: number, body: string) => {
      const off = offRow.has(r) || filtered.has(r), h = s.rows?.[r]
      return `<table:table-row table:style-name="${reg.row(h)}"${rep > 1 ? ` table:number-rows-repeated="${rep}"` : ''}${off ? ' table:visibility="collapse"' : ''}>${body}</table:table-row>`
    }
    const emptyRow = (r: number, rep: number) => rowTag(r, rep, '<table:table-cell/>')
    // Gliederung der leeren Zeilen dazwischen: gleiche Zeilen (Höhe, ausgeblendet) zusammenfassen
    const sameRow = (a: number, b: number) => (s.rows?.[a] ?? 0) === (s.rows?.[b] ?? 0) && (offRow.has(a) || filtered.has(a)) === (offRow.has(b) || filtered.has(b))
    const tail = s.hidden?.row?.find(x => x[1] === MAX_ROWS - 1)?.[0]
    const end = Math.max(maxRow, tail !== undefined ? tail - 1 : -1)
    for (let r = 0; r <= end;) {
      const list = rows.get(r)
      if (!list) { let e = r; while (e + 1 <= end && !rows.has(e + 1) && sameRow(e + 1, r)) e++; out.push(emptyRow(r, e - r + 1)); r = e + 1; continue }
      const body: string[] = []
      let at = 0
      const gap = (to: number) => { if (to > at) body.push(`<table:table-cell${to - at > 1 ? ` table:number-columns-repeated="${to - at}"` : ''}/>`); at = to }
      for (const { k, col } of list.sort((a, b) => a.col - b.col)) {
        gap(col)
        const c: Cell = s.cells[k] ?? {}, p = parseKey(k)
        // Auch unter einem Verbund kann Inhalt stehen; .ods nimmt ihn mit
        const under = cover.has(k), empty = under && c.v === undefined && c.f === undefined
        if (empty) { body.push('<table:covered-table-cell/>'); at = col + 1; continue }
        const spill = spills?.get(k), sp = under ? undefined : spans.get(k), tag = under ? 'table:covered-table-cell' : 'table:table-cell'
        const link = c.u
        const st = link && !c.s?.c
          ? { ...c.s, u: true, c: '#0563C1' } as Style : c.s
        const style = reg.cell(st)
        let v: Value | undefined = c.f === undefined && !over?.has(k) ? plainValue(c) : values.get(k)
        const at2 = `${s.name}!${k}`
        let formula = ''
        let arr = ''
        if (c.f !== undefined) {
          const f = writeFormula(c.f, env, !!spill), odf = f && excelToOdf(f.f)
          if (odf) {
            formula = ` table:formula="of:=${escAttr(odf)}"`
            if (f!.array) arr = ` table:number-matrix-columns-spanned="${spill ? spill.c2 - spill.c1 + 1 : 1}" table:number-matrix-rows-spanned="${spill ? spill.r2 - spill.r1 + 1 : 1}"`
          } else if (v != null) {
            const why = whyNot(c.f, n => findName(table.names, n) !== undefined)
            notes.add(why || !Object.keys(table.names ?? {}).length ? 'odfSource' : 'odfNames', at2, 1, why)
          }
        } else
        if (c.x) notes.add('odfSource', at2)
        // Einen festen Fehlerwert kennt .ods nur als Formel, die ihn nennt
        if (!formula && c.f === undefined && isError(v) && /^#(?:N\/A|VALUE!|REF!|DIV\/0!|NUM!|NAME\?|NULL!)$/.test(v.err)) formula = ` table:formula="of:=${v.err}"`
        const nf = st?.nf
        let attrsX = '', body2 = ''
        const txt = (x: string) => x.split('\n').map(l => `<text:p>${esc(l).replace(/^ +| {2,}/g, m => `<text:s text:c="${m.length}"/>`).replace(/\t/g, '<text:tab/>')}</text:p>`).join('')
        if (v == null || (typeof v === 'number' && !Number.isFinite(v))) { if (formula) { attrsX = ' office:value-type="string" office:string-value=""'; } }
        else if (isError(v)) { attrsX = ' office:value-type="string" office:string-value="" calcext:value-type="error"'; body2 = `<text:p>${esc(v.err)}</text:p>` }
        else if (typeof v === 'boolean') { attrsX = ` office:value-type="boolean" office:boolean-value="${v}" calcext:value-type="boolean"`; body2 = `<text:p>${lang === 'de' ? (v ? 'WAHR' : 'FALSCH') : v ? 'TRUE' : 'FALSE'}</text:p>` }
        else if (typeof v === 'number') {
          const shown = esc(show(v, nf, lang))
          // [feature:cellformat]
          if (nf?.k === 'code' && reg.lost.has(JSON.stringify(nf))) notes.add('numberFormat', at2)
          if (nf?.k === 'code' && isClock(nf) && v >= 0) attrsX = ` office:value-type="time" office:time-value="${span(v)}" calcext:value-type="time"`
          else if (nf?.k === 'code' && isDay(nf) && v >= 0 && v <= 2958465 && !noDay(v)) attrsX = ` office:value-type="date" office:date-value="${serial(v)}" calcext:value-type="date"`
          else if (nf?.k === 'code' && isPct(nf)) attrsX = ` office:value-type="percentage" office:value="${v}" calcext:value-type="percentage"`
          else
          // [/feature:cellformat]
          if (nf?.k === 'date' && v >= 0 && v <= 2958465 && !noDay(v)) attrsX = ` office:value-type="date" office:date-value="${serial(v)}" calcext:value-type="date"`
          else if (nf?.k === 'pct') attrsX = ` office:value-type="percentage" office:value="${v}" calcext:value-type="percentage"`
          else if (nf?.k === 'cur') attrsX = ` office:value-type="currency" office:currency="${/^[A-Z]{3}$/.test(nf.cur ?? 'EUR') ? nf.cur ?? 'EUR' : 'EUR'}" office:value="${v}" calcext:value-type="currency"`
          else attrsX = ` office:value-type="float" office:value="${v}" calcext:value-type="float"`
          body2 = `<text:p>${shown}</text:p>`
        } else {
          const t = v.slice(0, 32767)
          attrsX = formula ? ` office:value-type="string" office:string-value="${escAttr(t)}" calcext:value-type="string"` : ' office:value-type="string" calcext:value-type="string"'
          body2 = link ? `<text:p><text:a xlink:href="${escAttr(/^[a-z]+:/i.test(link) ? link : '#' + link.replace('!', '.'))}">${esc(t)}</text:a></text:p>` : txt(t)
        }
        if (c.f !== undefined && !formula && v == null) { v = '=' + c.f; attrsX = ` office:value-type="string" calcext:value-type="string"`; body2 = txt(v as string); notes.add('exportFormula', at2, 1, whyNot(c.f, n => findName(table.names, n) !== undefined)) }
        const rem = s.comments?.[k]
        const remark = rem ? `<office:annotation office:display="false"${'' }>${rem.by ? `<dc:creator>${esc(rem.by)}</dc:creator>` : ''}${rem.at && !Number.isNaN(Date.parse(rem.at)) ? `<dc:date>${new Date(rem.at).toISOString().slice(0, 19)}</dc:date>` : ''}${txt([rem.t, ...Object.values(rem.r ?? {}).map(x => `${x.by ? x.by + ': ' : ''}${x.t}`)].join('\n'))}</office:annotation>` : ''
        const here = pics.filter(x => x.r === p.row && x.c === p.col).map(x => frame(x))
        const spanX = sp ? ` table:number-columns-spanned="${sp[1]}" table:number-rows-spanned="${sp[0]}"` : ''
        body.push(`<${tag}${style !== 'Default' ? ` table:style-name="${style}"` : ''}${formula}${arr}${spanX}${attrsX}>${remark}${here.join('')}${body2}</${tag}>`)
        at = col + 1
      }
      out.push(rowTag(r, 1, body.join('') || '<table:table-cell/>'))
      r++
    }
    if (tail !== undefined) out.push(`<table:table-row table:style-name="${reg.row(undefined)}" table:number-rows-repeated="${MAX_ROWS - Math.max(tail, end + 1)}" table:visibility="collapse"><table:table-cell/></table:table-row>`)
    function frame(p: Pic): string {
      if (p.ch || p.sa || !p.f) { notes.add('odfDrawn', s.name); return '' }
      const f = table.files?.[p.f]
      if (!f || f.size) { notes.add('exportImage', s.name); return '' }
      const bytes = toBytes(f), pic = picture(bytes)
      if (!pic) { notes.add('exportImage', s.name); return '' }
      let name = pictures.get(p.f)
      if (!name) { name = `Pictures/image${pictures.size + 1}.${{ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }[pic.mime] ?? 'png'}`; pictures.set(p.f, name); files.push([name, bytes]) }
      const x = colX(p.c) + Math.min(p.x, (s.cols?.[p.c] ?? COL_W) - 1), y = rowY(p.r) + Math.min(p.y, (s.rows?.[p.r] ?? ROW_H) - 1), inch = (v: number) => `${num(v / 96)}in`
      return `<draw:frame draw:z-index="0" draw:name="Bild ${pictures.size}" table:end-cell-address="${esc(sheetRef(s.name))}.${colName(p.c)}${p.r + 1}" svg:x="${inch(x)}" svg:y="${inch(y)}" svg:width="${inch(p.w)}" svg:height="${inch(p.h)}"><draw:image xlink:href="${name}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>${p.alt ? `<svg:desc>${esc(p.alt)}</svg:desc>` : ''}</draw:frame>`
    }
    const db = s.filter ? `<table:database-range table:name="__Anonymous_Sheet_DB__${n}" table:target-range-address="${esc(sheetRef(s.name))}.${colName(s.filter.c1)}${s.filter.r + 1}:${esc(sheetRef(s.name))}.${colName(s.filter.c2)}${s.filter.r2 + 1}" table:display-filter-buttons="true"/>` : ''
    sheetsXml.push(`<table:table table:name="${escAttr(s.name)}" table:style-name="${s.state ? 'ta2' : 'ta1'}">${cols.join('')}${out.join('')}</table:table>`)
    if (db) dbs.push(db)
    const fr = s.freeze
    settings.push(`<config:config-item-map-entry config:name="${escAttr(s.name)}"><config:config-item config:name="CursorPositionX" config:type="int">0</config:config-item><config:config-item config:name="CursorPositionY" config:type="int">0</config:config-item>${fr?.c ? `<config:config-item config:name="HorizontalSplitMode" config:type="short">2</config:config-item><config:config-item config:name="HorizontalSplitPosition" config:type="int">${fr.c}</config:config-item><config:config-item config:name="PositionRight" config:type="int">${fr.c}</config:config-item>` : '<config:config-item config:name="HorizontalSplitMode" config:type="short">0</config:config-item>'}${fr?.r ? `<config:config-item config:name="VerticalSplitMode" config:type="short">2</config:config-item><config:config-item config:name="VerticalSplitPosition" config:type="int">${fr.r}</config:config-item><config:config-item config:name="PositionBottom" config:type="int">${fr.r}</config:config-item>` : '<config:config-item config:name="VerticalSplitMode" config:type="short">0</config:config-item>'}<config:config-item config:name="ActiveSplitRange" config:type="short">${fr?.r && fr?.c ? 3 : fr?.r ? 2 : 0}</config:config-item></config:config-item-map-entry>`)
  }
  const fonts = ['Segoe UI', ...reg.fonts].map(f => `<style:font-face style:name="${escAttr(f)}" svg:font-family="'${escAttr(f)}'"/>`).join('')
  const styles = `${HEAD}<office:document-styles ${NS} office:version="1.2"><office:font-face-decls>${fonts}</office:font-face-decls><office:styles><style:default-style style:family="table-cell"><style:text-properties style:font-name="Segoe UI" fo:font-size="10pt"/></style:default-style><style:style style:name="Default" style:family="table-cell"/></office:styles><office:automatic-styles><style:page-layout style:name="Mpm1"><style:page-layout-properties fo:page-width="21cm" fo:page-height="29.7cm" style:print-orientation="portrait"/></style:page-layout></office:automatic-styles><office:master-styles><style:master-page style:name="Default" style:page-layout-name="Mpm1"/></office:master-styles></office:document-styles>`
  const content = `${HEAD}<office:document-content ${NS} office:version="1.2"><office:font-face-decls>${fonts}</office:font-face-decls><office:automatic-styles>${reg.xml()}</office:automatic-styles><office:body><office:spreadsheet>${sheetsXml.join('')}${dbs.length ? `<table:database-ranges>${dbs.join('')}</table:database-ranges>` : ''}</office:spreadsheet></office:body></office:document-content>`
  const active = table.sheets[first]?.name ?? ''
  const settingsXml = `${HEAD}<office:document-settings ${NS} office:version="1.2"><office:settings><config:config-item-set config:name="ooo:view-settings"><config:config-item-map-indexed config:name="Views"><config:config-item-map-entry><config:config-item config:name="ViewId" config:type="string">view1</config:config-item><config:config-item-map-named config:name="Tables">${settings.join('')}</config:config-item-map-named><config:config-item config:name="ActiveTable" config:type="string">${escAttr(active)}</config:config-item></config:config-item-map-entry></config:config-item-map-indexed></config:config-item-set></office:settings></office:document-settings>`
  const meta = `${HEAD}<office:document-meta ${NS} office:version="1.2"><office:meta><meta:generator>dmOffice</meta:generator></office:meta></office:document-meta>`
  const manifest = `${HEAD}<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:version="1.2" manifest:media-type="${ODS_MIME}"/>${['content.xml', 'styles.xml', 'meta.xml', 'settings.xml'].map(f => `<manifest:file-entry manifest:full-path="${f}" manifest:media-type="text/xml"/>`).join('')}${[...pictures.values()].map(f => `<manifest:file-entry manifest:full-path="${f}" manifest:media-type="image/${/\.jpg$/.test(f) ? 'jpeg' : f.split('.').pop()}"/>`).join('')}</manifest:manifest>`
  return { data: await makeOdfZip(ODS_MIME, [['content.xml', content], ['styles.xml', styles], ['meta.xml', meta], ['settings.xml', settingsXml], ...files, ['META-INF/manifest.xml', manifest]]), notes: notes.list() }
}
const sheetRef = (n: string) => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(n) ? n : `'${n.replace(/'/g, "''")}'`
