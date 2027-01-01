// [feature:tablesmartart]
// SmartArt in Excel-Dateien: als Gruppe gewöhnlicher Formen (Kästen, Pfeile, Linien mit Text), die jedes Programm zeigt.
// Name und Beschreibung der Gruppe halten Layout, Farbschema und Gliederung fest; so wird beim Öffnen wieder SmartArt daraus.
import { isSmartArt, layoutSmart, type SmartArt, type SmartShape, SMART_KINDS, SMART_TONES } from '../smartart.ts'
import type { Pic } from '../images.ts'
import { esc, escAttr } from './xml.ts'

const EMU = 9525, TAG = 'dmOffice SmartArt'
const emu = (px: number) => Math.round(px * EMU)
const color = (c: string) => `<a:solidFill><a:srgbClr val="${c.slice(1).toUpperCase()}"/></a:solidFill>`
const GEOM: Record<Exclude<SmartShape['k'], 'line'>, string> = { rect: 'rect', round: 'roundRect', ellipse: 'ellipse', arrow: 'rightArrow', tri: 'triangle', trap: 'trapezoid' }

function shape(s: SmartShape, id: number): string {
  const flipH = s.w < 0, flipV = s.h < 0, x = flipH ? s.x + s.w : s.x, y = flipV ? s.y + s.h : s.y
  const xfrm = `<a:xfrm${s.rot ? ` rot="${Math.round(s.rot * 60000)}"` : ''}${flipH ? ' flipH="1"' : ''}${flipV ? ' flipV="1"' : ''}><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(Math.abs(s.w))}" cy="${emu(Math.abs(s.h))}"/></a:xfrm>`
  const ln = s.line ? `<a:ln w="${emu(s.lw ?? 1)}">${color(s.line)}</a:ln>` : '<a:ln><a:noFill/></a:ln>'
  if (s.k === 'line') return `<xdr:cxnSp macro=""><xdr:nvCxnSpPr><xdr:cNvPr id="${id}" name="Linie ${id}"/><xdr:cNvCxnSpPr/></xdr:nvCxnSpPr><xdr:spPr>${xfrm}<a:prstGeom prst="line"><a:avLst/></a:prstGeom>${ln}</xdr:spPr></xdr:cxnSp>`
  // Trapez: Einzug der oberen Ecken in Tausendstel Prozent der kürzeren Seite
  const adj = s.k === 'trap' ? `<a:gd name="adj" fmla="val ${Math.round(Math.max(0, s.w * (1 - (s.top ?? 0)) / 2) / Math.max(1, Math.min(s.w, s.h)) * 100000)}"/>` : s.k === 'round' ? '<a:gd name="adj" fmla="val 10000"/>' : ''
  const body = s.text?.length && s.fs ? `<xdr:txBody><a:bodyPr wrap="square" lIns="45720" tIns="45720" rIns="45720" bIns="45720" anchor="ctr" rtlCol="0"><a:normAutofit/></a:bodyPr><a:lstStyle/>${s.text.map((t, i) => {
    const sz = Math.max(100, Math.round((i ? s.fs! * .85 : s.fs!) * 75))
    return `<a:p><a:pPr algn="${s.left ? 'l' : 'ctr'}"/><a:r><a:rPr lang="de-DE" sz="${sz}">${color(s.color ?? '#FFFFFF')}</a:rPr><a:t>${esc(t)}</a:t></a:r></a:p>`
  }).join('')}</xdr:txBody>` : ''
  return `<xdr:sp macro="" textlink=""><xdr:nvSpPr><xdr:cNvPr id="${id}" name="Form ${id}"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr>${xfrm}<a:prstGeom prst="${GEOM[s.k]}"><a:avLst>${adj}</a:avLst></a:prstGeom>${s.fill ? color(s.fill) : '<a:noFill/>'}${ln}</xdr:spPr>${body}</xdr:sp>`
}

/** Gruppe für die Zeichnung des Blatts; id: erste freie Nummer, Rückgabe mit der nächsten freien */
export function smartGroup(p: Pic & { sa: SmartArt }, id: number): { xml: string; next: number } {
  const shapes = layoutSmart(p.sa, p.w, p.h), w = emu(p.w), h = emu(p.h)
  const kids = shapes.map((s, i) => shape(s, id + 1 + i)).join('')
  return {
    xml: `<xdr:grpSp><xdr:nvGrpSpPr><xdr:cNvPr id="${id}" name="${TAG} ${p.sa.k} ${p.sa.tone ?? 'blue'}" descr="${escAttr(p.sa.text)}"/><xdr:cNvGrpSpPr/></xdr:nvGrpSpPr>`
      + `<xdr:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${w}" cy="${h}"/><a:chOff x="0" y="0"/><a:chExt cx="${w}" cy="${h}"/></a:xfrm></xdr:grpSpPr>${kids}</xdr:grpSp>`,
    next: id + 1 + shapes.length,
  }
}

/** Gruppe aus einer Datei: SmartArt, wenn Name und Beschreibung von dmOffice stammen */
export function readSmart(name: string | undefined, descr: string | undefined): SmartArt | null {
  const m = name && new RegExp(`^${TAG} (\\w+) (\\w+)$`).exec(name)
  if (!m || descr === undefined || !SMART_KINDS.includes(m[1] as SmartArt['k']) || !SMART_TONES.includes(m[2] as never)) return null
  const sa = { k: m[1], text: descr.replace(/\r\n?/g, '\n'), ...(m[2] === 'blue' ? {} : { tone: m[2] }) }
  return isSmartArt(sa) ? sa : null
}
// [/feature:tablesmartart]
