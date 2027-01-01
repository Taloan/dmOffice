// Bilder eines Excel-Blatts (xl/drawings): Lage, Größe und Ausschnitt, in beide Richtungen. Verknüpfte Bilder werden nie abgerufen.
import { type ImageFile, MAX_SIDE, type Pic, picture, redraw, toBytes } from '../images.ts'
import { COL_W } from '../grid.ts'
import type { Sheet, Table } from '../table.ts'
import type { Notes } from './notes.ts'
import type { Rel } from './rels.ts'
import { attr, escAttr, flag, scan } from './xml.ts'
// [feature:tablecharts]
import { type ChartParts, chartFrame } from './charts.ts'
// [/feature:tablecharts]
// [feature:tablesmartart]
import type { SmartArt } from '../smartart.ts'
import { readSmart, smartGroup } from './smartart.ts'
// [/feature:tablesmartart]

/** EMU je Pixel bei 96 dpi */
const EMU = 9525

// ---------------- Lesen ----------------

interface El { n: string; a: string; k: El[]; t: string }
function tree(xml: string): El {
  const root: El = { n: '', a: '', k: [], t: '' }, open = [root]
  scan(xml, { open(n, a) { const e = { n, a, k: [], t: '' }; open[open.length - 1].k.push(e); open.push(e) }, text(s) { open[open.length - 1].t += s }, close() { open.pop() } })
  return root.k[0] ?? root
}
const kid = (e: El | undefined, ...names: string[]): El | undefined => names.reduce<El | undefined>((x, n) => x?.k.find(y => y.n === n), e)
const num = (e: El | undefined, k: string) => Number(e && attr(e.a, k) || 0) || 0
const count = (e: El, n: string): number => (e.n === n ? 1 : 0) + e.k.reduce((s, x) => s + count(x, n), 0)

/** Maße in Excel: Breite einer Spalte und Höhe einer Zeile in Pixeln */
export interface Metrics { col: (i: number) => number; row: (i: number) => number }
interface Rect { x: number; y: number; w: number; h: number }
export interface FoundPic { target: string; at: Omit<Pic, 'f'>; /** gedreht oder gespiegelt */ turned: boolean }
// [feature:xlsxkeep]
/** look: mit Rahmen, Form, Effekt oder Farbänderung, die dmOffice nicht zeigt */
export interface FoundPic { look?: true; /** trägt einen Link oder ein Makro */ act?: true }
// [/feature:xlsxkeep]
/** linked: Bilder, die nur als Adresse in der Datei stehen; other: Bilder ohne lesbare Daten. Dazu die Anzahl der Diagramme und Formen. */
export interface Found {
  pics: FoundPic[]; linked: number; other: number; charts: number; objects: number
  frames: { target: string; at: Omit<Pic, 'f'> }[] // [feature:tablecharts]
  smart: { sa: SmartArt; at: Omit<Pic, 'f'> }[] // [feature:tablesmartart]
}

/** Stelle in Pixeln vom Rand → Zelle und Abstand von ihrer Ecke */
function locate(px: number, size: (i: number) => number, max: number): [number, number] {
  let i = 0
  for (px = Math.max(0, px); i < max; i++) { const s = size(i); if (px < s) break; px -= s }
  return [i, Math.round(px)]
}
export function readDrawing(xml: string, rels: Map<string, Rel>, m: Metrics, max: { rows: number; cols: number }): Found {
  const out: Found = {
    pics: [], linked: 0, other: 0, charts: 0, objects: 0,
    frames: [], // [feature:tablecharts]
    smart: [], // [feature:tablesmartart]
  }, root = tree(xml)
  const sum = (size: (i: number) => number, n: number) => { let s = 0; for (let i = 0; i < n; i++) s += size(i); return s }
  const corner = (e: El | undefined) => { const n = (k: string) => Number(kid(e, k)?.t.trim()) || 0; return { r: Math.min(max.rows, Math.max(0, n('row'))), c: Math.min(max.cols, Math.max(0, n('col'))), x: Math.max(0, n('colOff')) / EMU, y: Math.max(0, n('rowOff')) / EMU } }
  for (const a of root.k) {
    if (!/Anchor$/.test(a.n)) continue
    const from = corner(kid(a, 'from')), ext = kid(a, 'ext'), pos = kid(a, 'pos')
    // Excel rückt einen Abstand, der über die Zelle hinausgeht, an deren Rand
    from.x = Math.min(from.x, m.col(from.c)); from.y = Math.min(from.y, m.row(from.r))
    let box: Rect = { x: 0, y: 0, w: num(ext, 'cx') / EMU, h: num(ext, 'cy') / EMU }
    if (a.n === 'absoluteAnchor') { const [c, x] = locate(num(pos, 'x') / EMU, m.col, max.cols), [r, y] = locate(num(pos, 'y') / EMU, m.row, max.rows); Object.assign(from, { c, x, r, y }) }
    else if (a.n === 'twoCellAnchor') {
      const to = corner(kid(a, 'to')), span = (size: (i: number) => number, p: number, dp: number, q: number, dq: number) => { let s = -dp; for (let i = p; i < q; i++) s += size(i); return s + Math.min(dq, size(q)) }
      box = { ...box, w: span(m.col, from.c, from.x, to.c, to.x), h: span(m.row, from.r, from.y, to.r, to.y) }
    }
    /** Lage auf dem Blatt für den Platz box innerhalb des Ankers */
    const place = (box: Rect, spare?: El) => {
      const x = box.x, y = box.y, [c, dx] = x || y ? locate(sum(m.col, from.c) + from.x + x, m.col, max.cols) : [from.c, Math.round(from.x)], [r, dy] = x || y ? locate(sum(m.row, from.r) + from.y + y, m.row, max.rows) : [from.r, Math.round(from.y)]
      const side = (v: number, alt: number) => Math.max(1, Math.min(MAX_SIDE, Math.round(v > 0 ? v : alt / EMU || 100)))
      return { r, c, x: dx, y: dy, w: side(box.w, num(spare, 'cx')), h: side(box.h, num(spare, 'cy')) }
    }
    /** box: Platz des Elements innerhalb des Ankers */
    const walk = (e: El, box: Rect) => {
      if (e.n === 'AlternateContent') { for (const x of kid(e, 'Choice')?.k ?? []) walk(x, box); return }
      // [feature:tablesmartart]
      if (e.n === 'grpSp') {
        const about = kid(e, 'nvGrpSpPr', 'cNvPr'), sa = about && readSmart(attr(about.a, 'name'), attr(about.a, 'descr'))
        if (sa) { out.smart.push({ sa, at: place(box, kid(e, 'grpSpPr', 'xfrm', 'ext')) }); return }
      }
      // [/feature:tablesmartart]
      // [feature:tablecharts]
      if (e.n === 'graphicFrame') {
        const say = kid(e, 'nvGraphicFramePr', 'cNvPr'), told = (say && attr(say.a, 'descr') || '').trim().slice(0, 1000)
        const c = kid(e, 'graphic', 'graphicData', 'chart'), rel = rels.get(c && attr(c.a, 'r:id') || '')
        if (rel && !rel.external) out.frames.push({ target: rel.target, at: { ...place(box, kid(e, 'xfrm', 'ext')), ...(told ? { alt: told } : {}) } })
        if (rel && !rel.external) return
      }
      // [/feature:tablecharts]
      if (e.n === 'grpSp') {
        // Gruppe: Ihre Teile stehen in eigenen Koordinaten (chOff, chExt)
        const x = kid(e, 'grpSpPr', 'xfrm'), o = kid(x, 'chOff'), s = kid(x, 'chExt'), kx = box.w / (num(s, 'cx') || 1), ky = box.h / (num(s, 'cy') || 1)
        for (const p of e.k) {
          const f = kid(p, p.n === 'grpSp' ? 'grpSpPr' : 'spPr', 'xfrm'), q = kid(f, 'off'), z = kid(f, 'ext')
          walk(p, { x: box.x + (num(q, 'x') - num(o, 'x')) * kx, y: box.y + (num(q, 'y') - num(o, 'y')) * ky, w: num(z, 'cx') * kx, h: num(z, 'cy') * ky })
        }
        return
      }
      if (e.n === 'graphicFrame') { out.charts++; return }
      if (e.n === 'sp' || e.n === 'cxnSp' || e.n === 'contentPart') { out.objects++; return }
      if (e.n !== 'pic') return
      const blip = kid(e, 'blipFill', 'blip'), rel = rels.get(blip && attr(blip.a, 'r:embed') || ''), xfrm = kid(e, 'spPr', 'xfrm'), src = kid(e, 'blipFill', 'srcRect'), about = kid(e, 'nvPicPr', 'cNvPr')
      if (!rel || rel.external) { if (rel?.external || blip && attr(blip.a, 'r:link')) out.linked++; else out.other++; return }
      const cut = ['l', 't', 'r', 'b'].map(k => Math.max(0, Math.min(.99, num(src, k) / 1e5))) as Pic['crop'] & object
      const alt = (about && attr(about.a, 'descr') || '').trim().slice(0, 1000)
      out.pics.push({ target: rel.target, turned: num(xfrm, 'rot') % 21_600_000 !== 0 || !!xfrm && (flag(xfrm.a, 'flipH') || flag(xfrm.a, 'flipV')),
        at: { ...place(box, kid(xfrm, 'ext')), ...(cut.some(v => v > 0) && cut[0] + cut[2] < 1 && cut[1] + cut[3] < 1 ? { crop: cut } : {}), ...(alt ? { alt } : {}) } })
      // [feature:xlsxkeep]
      const sp = kid(e, 'spPr'), line = kid(sp, 'ln'), geo = kid(sp, 'prstGeom')
      if (line?.k.some(x => /Fill$/.test(x.n) && x.n !== 'noFill') || kid(sp, 'effectLst')?.k.length || geo && (attr(geo.a, 'prst') ?? 'rect') !== 'rect' || ['custGeom', 'effectDag', 'scene3d', 'sp3d'].some(n => kid(sp, n)) || blip!.k.some(x => x.n !== 'extLst') || count(blip!, 'imgEffect')) out.pics[out.pics.length - 1].look = true
      if (about?.k.some(x => /^hlink/.test(x.n)) || attr(e.a, 'macro')) out.pics[out.pics.length - 1].act = true
      // [/feature:xlsxkeep]
    }
    for (const e of a.k) walk(e, box)
  }
  // Unbekannter Aufbau: wenigstens melden, was darin steckt
  if (!root.k.some(a => /Anchor$/.test(a.n))) { out.other += count(root, 'pic'); out.charts += count(root, 'graphicFrame') }
  return out
}

// ---------------- Schreiben ----------------

const DRAW = 'http://schemas.openxmlformats.org/drawingml/2006/', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
/** Höhe einer Zeile ohne eigene Angabe in der geschriebenen Datei (defaultRowHeight 15 Punkt) */
const ROW_OUT = 20
const ENDING: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/gif': 'gif' }

export class Media {
  readonly files: [string, Uint8Array][] = []
  private readonly done = new Map<string, Promise<string | null>>()
  private readonly table: Table
  constructor(t: Table) { this.table = t }
  /** Name der Bilddatei; null: Das Bild lässt sich nicht in die Datei schreiben */
  name(id: string): Promise<string | null> {
    let p = this.done.get(id)
    if (!p) this.done.set(id, p = this.write(id))
    return p
  }
  private async write(id: string): Promise<string | null> {
    const f = this.table.files?.[id]
    if (!f || f.size) return null
    let out: ImageFile | null = f, bytes = toBytes(f)
    const p = picture(bytes)
    if (!p) return null
    // Excel liest kein WebP und beachtet die Drehung aus der Kamera nicht
    if (!ENDING[p.mime] || p.turned) { out = await redraw({ ...f, mime: p.mime }).catch(() => null); if (out) bytes = toBytes(out); else if (!ENDING[p.mime]) return null }
    const name = `image${this.files.length + 1}.${ENDING[out?.mime ?? p.mime] ?? ENDING[p.mime]}`
    this.files.push([`xl/media/${name}`, bytes])
    return name
  }
}
/** Zeichnung eines Blatts und ihre Verweise; null: keine Bilder */
export async function writeDrawing(
  s: Sheet, media: Media, notes: Notes,
  charts?: ChartParts, // [feature:tablecharts]
): Promise<{ xml: string; rels: string } | null> {
  const ids = new Map<string, string>(), out: string[] = []
  let next = 2
  const anchor = (p: Pic) => (inner: string) => {
    const x = Math.min(p.x, (s.cols?.[p.c] ?? COL_W) - 1), y = Math.min(p.y, (s.rows?.[p.r] ?? ROW_OUT) - 1), emu = (px: number) => Math.round(px * EMU)
    return `<xdr:oneCellAnchor><xdr:from><xdr:col>${p.c}</xdr:col><xdr:colOff>${emu(Math.max(0, x))}</xdr:colOff><xdr:row>${p.r}</xdr:row><xdr:rowOff>${emu(Math.max(0, y))}</xdr:rowOff></xdr:from><xdr:ext cx="${emu(p.w)}" cy="${emu(p.h)}"/>${inner}<xdr:clientData/></xdr:oneCellAnchor>`
  }
  for (const p of Object.values(s.images ?? {})) {
    // [feature:tablecharts]
    if (p.ch) {
      // [feature:xlsxkeep]
      const raw = p.cx && p.ch.src ? charts?.kept(s, p.ch, p.cx) ?? null : null
      if (p.cx && p.ch.src && raw === null) notes.add('chartLook', s.name)
      const part = charts?.add(s, p.ch, raw)
      // [feature:xlsxkeep:else]
      // const part = charts?.add(s, p.ch)
      // [/feature:xlsxkeep]
      if (!part) { notes.add('exportImage', s.name); continue }
      const id = `rIdC${ids.size + 1}`
      ids.set(`chart:${part}`, id)
      out.push(chartFrame(p, next++, id, anchor(p)))
      continue
    }
    // [/feature:tablecharts]
    // [feature:tablesmartart]
    if (p.sa) {
      const g = smartGroup({ ...p, sa: p.sa }, next)
      next = g.next
      out.push(anchor(p)(g.xml))
      continue
    }
    // [/feature:tablesmartart]
    // Eine gerade Linie bleibt gerade: Hier hat sie einen Pixel, in der Datei keinen
    const name = await media.name(p.f)
    if (!name) { notes.add('exportImage', s.name); continue }
    if (!ids.has(name)) ids.set(name, `rId${ids.size + 1}`)
    const n = next++, emu = (px: number) => Math.round(px * EMU), cut = p.crop?.map(v => Math.round(v * 1e5)), label = `id="${n}" name="Bild ${n - 1}"${p.alt ? ` descr="${escAttr(p.alt)}"` : ''}`
    out.push(anchor(p)(`<xdr:pic><xdr:nvPicPr><xdr:cNvPr ${label}/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="${ids.get(name)}"/>${cut ? `<a:srcRect l="${cut[0]}" t="${cut[1]}" r="${cut[2]}" b="${cut[3]}"/>` : ''}<a:stretch><a:fillRect/></a:stretch></xdr:blipFill>`
      + `<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(p.w)}" cy="${emu(p.h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>`))
  }
  return out.length ? {
    xml: `${HEAD}<xdr:wsDr xmlns:xdr="${DRAW}spreadsheetDrawing" xmlns:a="${DRAW}main" xmlns:r="${REL}">${out.join('')}</xdr:wsDr>`,
    rels: `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${[...ids].map(([name, id]) => name.startsWith('chart:') ? `<Relationship Id="${id}" Type="${REL}/chart" Target="../charts/${name.slice(6)}"/>` : `<Relationship Id="${id}" Type="${REL}/image" Target="../media/${name}"/>`).join('')}</Relationships>`,
  } : null
}
