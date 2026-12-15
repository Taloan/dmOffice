// PDF in der Anhang-Vorschau: Seitenbilder vom Server, darüber eine unsichtbare Textschicht zum Markieren. Auf Seiten ohne
// Text (Scans) lässt sich ein Rahmen aufziehen, den die Texterkennung ausliest.
import { Button, Spinner, Text, makeStyles, tokens } from '@fluentui/react-components'
import { Copy20Regular, ScanText20Regular, TextAdd20Regular } from '@fluentui/react-icons'
import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../i18n'
import { selectedPdfText } from './pdfSelection'

interface Span { x: number; y: number; w: number; h: number; t: string }
interface Layer { w: number; h: number; lines: Span[][] }
type Region = (page: number, x0: number, y0: number, x1: number, y1: number) => Promise<{ text: string; ocr: boolean }>

const MAX_PAGES = 100
/** Punkt in Bildschirmpunkte bei 100 %. */
const PT = 96 / 72

const useStyles = makeStyles({
  scroll: { flex: 1, minHeight: 0, overflow: 'auto', padding: '16px', display: 'flex', flexDirection: 'column', gap: '16px' },
  page: { position: 'relative', flexShrink: 0, marginLeft: 'auto', marginRight: 'auto', backgroundColor: '#fff', boxShadow: tokens.shadow8, overflow: 'hidden' },
  img: { display: 'block', width: '100%', height: '100%', userSelect: 'none', pointerEvents: 'none' },
  // Textschicht: unsichtbar, nur die Markierung ist zu sehen
  layer: {
    position: 'absolute', inset: 0, overflow: 'hidden', lineHeight: 1, color: 'transparent', cursor: 'text', fontFamily: 'sans-serif',
    '& span': { position: 'absolute', whiteSpace: 'pre', transformOrigin: '0 0', userSelect: 'text' },
    '& span::selection': { backgroundColor: 'rgba(0, 100, 220, 0.3)', color: 'transparent' },
    '& br': { userSelect: 'none' },
  },
  frame: { position: 'absolute', inset: 0, cursor: 'crosshair', userSelect: 'none' },
  rect: { position: 'absolute', border: '2px solid #0f6cbd', backgroundColor: 'rgba(15,108,189,0.15)', pointerEvents: 'none' },
  float: {
    position: 'fixed', zIndex: 5, display: 'flex', alignItems: 'center', gap: '4px', padding: '4px', borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1, border: `1px solid ${tokens.colorNeutralStroke1}`, boxShadow: tokens.shadow16,
  },
  hint: { flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', flexWrap: 'wrap', padding: '4px 12px', fontSize: '12px', color: tokens.colorNeutralForeground3, borderTop: `1px solid ${tokens.colorNeutralStroke2}`, textAlign: 'center' },
})

let measure: CanvasRenderingContext2D | null = null
function textWidth(text: string, size: number): number {
  measure ??= document.createElement('canvas').getContext('2d')
  if (!measure) return 0
  measure.font = `${size}px sans-serif`
  return measure.measureText(text).width
}

const TextLayer = memo(function TextLayer({ lines, width, height, className }: { lines: Span[][]; width: number; height: number; className: string }) {
  return (
    <div className={className} data-textlayer="1">
      {lines.map((line, l) => <Fragment key={l}>
        {line.map((p, i) => {
          const size = Math.max(1, p.h * height), natural = textWidth(p.t, size)
          return <span key={i} data-line={`${l}`} style={{ left: p.x * width, top: p.y * height, fontSize: size, transform: natural > 0 ? `scaleX(${p.w * width / natural})` : undefined }}>{p.t}</span>
        })}
        <br />
      </Fragment>)}
    </div>
  )
})

export function AttPdf({ url, title, textUrl, region, zoom, touch, onZoom, onPage, onStep, onCopy, onInsert }: {
  url: string; title: string; textUrl: string; region: Region
  zoom: number | 'auto' | 'fit'; touch: boolean
  onZoom: (percent: number) => void; onPage: (page: number, count: number) => void; onStep: (d: 1 | -1) => void
  onCopy: (text: string) => void; onInsert?: (text: string) => void
}) {
  const s = useStyles()
  const [count, setCount] = useState<number | null>(null)
  const [layers, setLayers] = useState<Layer[] | null>(null)
  const [ocr, setOcr] = useState(false)
  const [ratios, setRatios] = useState<Record<number, number>>({})
  const [box, setBox] = useState(0)
  const scroller = useRef<HTMLDivElement | null>(null)
  const observer = useRef<ResizeObserver | null>(null)

  useEffect(() => {
    let alive = true
    fetch(`${url}&pdfpages=1`, { credentials: 'same-origin' }).then(r => r.ok ? r.json() : Promise.reject()).then(r => alive && setCount(r.count))
      .catch(() => alive && setCount(0))
    fetch(textUrl, { credentials: 'same-origin' }).then(r => r.ok ? r.json() : Promise.reject())
      .then(r => { if (alive) { setLayers(r.pages ?? []); setOcr(!!r.ocr) } }).catch(() => alive && setLayers([]))
    return () => { alive = false }
  }, [url, textUrl])

  const attach = useCallback((el: HTMLDivElement | null) => {
    scroller.current = el
    observer.current?.disconnect()
    if (!el) return
    // Ausgeblendet (Reiter „Mail“ am Handy) hat die Fläche keine Breite: dann die letzte behalten
    observer.current = new ResizeObserver(() => { if (el.clientWidth) setBox(el.clientWidth) })
    observer.current.observe(el)
    if (el.clientWidth) setBox(el.clientWidth)
  }, [])

  const shown = Math.min(count ?? 0, MAX_PAGES)
  const natural = (n: number) => (layers?.[n]?.w ?? 595) * PT
  const widest = Math.max(1, ...Array.from({ length: Math.max(1, shown) }, (_, n) => natural(n)))
  const fit = box ? Math.max(0.1, (box - 32) / widest) : 1
  const scale = zoom === 'fit' ? fit : zoom === 'auto' ? Math.min(1.25, fit) : zoom / 100
  const percent = Math.round(scale * 100)
  const report = useRef(onZoom); report.current = onZoom
  useEffect(() => report.current(percent), [percent])

  // Seite in der Mitte der Ansicht
  const pageRef = useRef(onPage); pageRef.current = onPage
  const current = useCallback(() => {
    const el = scroller.current
    if (!el || !shown || !el.clientHeight) return
    const mid = el.getBoundingClientRect().top + el.clientHeight / 2
    const nodes = el.querySelectorAll<HTMLElement>('[data-page]')
    let page = 1
    nodes.forEach((node, i) => { if (node.getBoundingClientRect().top <= mid) page = i + 1 })
    pageRef.current(page, count ?? shown)
  }, [shown, count])
  useEffect(current, [current, scale])

  const stepRef = useRef(onStep); stepRef.current = onStep
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const wheel = (e: WheelEvent) => { if (!e.ctrlKey) return; e.preventDefault(); stepRef.current(e.deltaY < 0 ? 1 : -1) }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [shown])

  // Knöpfe zur Markierung („Kopieren“, „In die Antwort einfügen“) unter ihrem Ende
  const [selection, setSelection] = useState<{ text: string; x: number; y: number } | null>(null)
  const readSelection = useCallback(() => {
    const el = scroller.current, sel = window.getSelection()
    if (!el || !sel || sel.isCollapsed || !sel.rangeCount) { setSelection(null); return }
    const range = sel.getRangeAt(0)
    const text = selectedPdfText(el, range)
    const rects = range.getClientRects()
    const last = rects[rects.length - 1], view = el.getBoundingClientRect()
    if (!text || !last || last.bottom < view.top || last.top > view.bottom) { setSelection(null); return }
    const width = Math.min(340, window.innerWidth - 16)
    setSelection({ text, x: Math.max(8, Math.min(last.right - width / 2, window.innerWidth - width - 8)), y: Math.min(last.bottom + 8, view.bottom - 48) })
  }, [])
  useEffect(() => {
    let h: ReturnType<typeof setTimeout> | undefined
    const change = () => { clearTimeout(h); h = setTimeout(readSelection, 150) }
    // Strg+C: Zeilen und Leerzeichen so wie in der PDF
    const copy = (e: ClipboardEvent) => {
      const el = scroller.current, sel = window.getSelection()
      if (!el || !sel || sel.isCollapsed || !sel.rangeCount) return
      const text = selectedPdfText(el, sel.getRangeAt(0))
      if (text && el.contains(sel.getRangeAt(0).commonAncestorContainer)) { e.preventDefault(); e.clipboardData?.setData('text/plain', text) }
    }
    document.addEventListener('selectionchange', change)
    document.addEventListener('copy', copy)
    return () => { clearTimeout(h); document.removeEventListener('selectionchange', change); document.removeEventListener('copy', copy) }
  }, [readSelection])

  // Rahmen auf Seiten ohne Text
  const [drawTouch, setDrawTouch] = useState(false)
  const [drag, setDrag] = useState<{ page: number; x0: number; y0: number; x1: number; y1: number } | null>(null)
  const [found, setFound] = useState<{ text: string | null; x: number; y: number } | null>(null)
  const request = useRef(0)
  const scanned = !!layers && ocr && Array.from({ length: shown }, (_, n) => n).some(n => layers[n] && layers[n].lines.length === 0)
  const point = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) }
  }
  const finish = async (e: React.PointerEvent) => {
    const d = drag
    if (!d) return
    if (Math.abs(d.x1 - d.x0) < 0.01 || Math.abs(d.y1 - d.y0) < 0.005) { setDrag(null); return }
    const width = Math.min(340, window.innerWidth - 16)
    const view = scroller.current!.getBoundingClientRect()
    const at = { x: Math.max(8, Math.min(e.clientX - width / 2, window.innerWidth - width - 8)), y: Math.min(e.clientY + 12, view.bottom - 56) }
    const n = ++request.current
    setFound({ text: null, ...at })
    try {
      const r = await region(d.page, d.x0, d.y0, d.x1, d.y1)
      if (n === request.current) setFound({ text: r.text, ...at })
    } catch { if (n === request.current) setFound({ text: '', ...at }) }
  }
  const clearFrame = () => { request.current++; setDrag(null); setFound(null) }
  useEffect(() => { clearFrame() }, [scale])

  const widths = useMemo(() => Array.from({ length: shown }, (_, n) => Math.round(natural(n) * scale)), [shown, layers, scale]) // eslint-disable-line react-hooks/exhaustive-deps

  if (count === null) return <Spinner style={{ margin: 'auto' }} />
  if (count === 0) return <Text style={{ margin: 'auto', textAlign: 'center', padding: 24 }}>{t('Diese PDF lässt sich hier nicht anzeigen.')}</Text>
  const buttons = (text: string, done: () => void) => <>
    <Button size="small" appearance="subtle" icon={<Copy20Regular />} onClick={() => { onCopy(text); done() }}>{t('Kopieren')}</Button>
    {onInsert && <Button size="small" appearance="primary" icon={<TextAdd20Regular />} onClick={() => { onInsert(text); done() }}>{t('In die Antwort einfügen')}</Button>}
  </>
  return <>
    <div className={s.scroll} ref={attach} onScroll={() => { current(); readSelection(); if (found) clearFrame() }}>
      {widths.map((w, n) => {
        const layer = layers?.[n]
        const ratio = ratios[n] ?? (layer ? layer.h / layer.w : 1.414)
        const h = Math.round(w * ratio)
        const image = Math.min(2000, Math.max(400, Math.ceil(w * (window.devicePixelRatio || 1) / 400) * 400))
        const empty = !!layer && layer.lines.length === 0 && ocr
        return (
          <div key={n} className={s.page} data-page={n + 1} style={{ width: w, height: h }}>
            <img className={s.img} loading="lazy" draggable={false} src={`${url}&pdfpage=${n}&width=${image}`} alt={t('{name} – Seite {n}', { name: title, n: n + 1 })}
              onLoad={e => { const i = e.currentTarget; if (i.naturalWidth) { const r = i.naturalHeight / i.naturalWidth; setRatios(m => Math.abs((m[n] ?? 0) - r) < 0.001 ? m : { ...m, [n]: r }) } }} />
            {layer && layer.lines.length > 0 && <TextLayer lines={layer.lines} width={w} height={h} className={s.layer} />}
            {empty && (!touch || drawTouch) && <div className={s.frame} style={{ touchAction: drawTouch ? 'none' : undefined }} data-frame={n}
              onPointerDown={e => { if (e.button !== 0) return; if (e.pointerType === 'touch' && !drawTouch) return; e.preventDefault(); clearFrame(); e.currentTarget.setPointerCapture(e.pointerId); const p = point(e); setDrag({ page: n, x0: p.x, y0: p.y, x1: p.x, y1: p.y }) }}
              onPointerMove={e => { if (!e.currentTarget.hasPointerCapture(e.pointerId)) return; const p = point(e); setDrag(d => d && { ...d, x1: p.x, y1: p.y }) }}
              onPointerUp={e => { if (!e.currentTarget.hasPointerCapture(e.pointerId)) return; e.currentTarget.releasePointerCapture(e.pointerId); finish(e) }}
              onPointerCancel={clearFrame}>
              {drag?.page === n && <div className={s.rect} style={{ left: `${Math.min(drag.x0, drag.x1) * 100}%`, top: `${Math.min(drag.y0, drag.y1) * 100}%`, width: `${Math.abs(drag.x1 - drag.x0) * 100}%`, height: `${Math.abs(drag.y1 - drag.y0) * 100}%` }} />}
            </div>}
          </div>
        )
      })}
      {count > shown && <Text size={200} style={{ textAlign: 'center' }}>{t('Angezeigt werden die ersten {n} Seiten.', { n: shown })}</Text>}
    </div>
    {scanned && <div className={s.hint}>
      {touch
        ? <Button size="small" appearance={drawTouch ? 'primary' : 'secondary'} icon={<ScanText20Regular />} aria-pressed={drawTouch} onClick={() => { setDrawTouch(v => !v); clearFrame() }}>{t('Text aus Bild übernehmen')}</Button>
        : <span>{t('Auf Seiten ohne markierbaren Text kannst du einen Rahmen um eine Stelle ziehen. Die Texterkennung liest ihn dann aus.')}</span>}
      {touch && drawTouch && <span>{t('Ziehe einen Rahmen um den Text.')}</span>}
    </div>}
    {selection && !found && <div className={s.float} style={{ left: selection.x, top: selection.y }} onMouseDown={e => e.preventDefault()} onPointerDown={e => e.preventDefault()}>
      {buttons(selection.text, () => { window.getSelection()?.removeAllRanges(); setSelection(null) })}
    </div>}
    {found && <div className={s.float} style={{ left: found.x, top: found.y }} onMouseDown={e => e.preventDefault()}>
      {found.text === null ? <><Spinner size="tiny" /><Text size={200}>{t('Text wird erkannt …')}</Text></>
        : found.text ? buttons(found.text, clearFrame)
        : <><Text size={200} style={{ padding: '0 6px' }}>{t('Kein Text erkannt')}</Text><Button size="small" appearance="subtle" onClick={clearFrame}>{t('Schließen')}</Button></>}
    </div>}
  </>
}
