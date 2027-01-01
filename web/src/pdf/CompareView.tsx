// [feature:pdfconvert]
// Zwei PDFs nebeneinander: links die geöffnete, rechts die andere Datei, dazu die Liste der Änderungen (compare.ts).
// Seiten ohne vergleichbaren Text vergleicht die Ansicht im Hintergrund als Bild.
import { Button, Dropdown, Option, Spinner, Switch, Text, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { ArrowLeft24Regular, ChevronDown20Regular, ChevronUp20Regular } from '@fluentui/react-icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../i18n'
import { useHistoryClose } from '../shell/mobile'
import { CMP_IMAGE, type CmpChange, type CmpDiff, type CmpEntry, cmpEntries, cmpFields, cmpItems, cmpLow, type CmpPage, type CmpPair, type CmpResult, cmpScope, cmpShown, comparePdf, imageDiff, lookOf } from './compare.ts'
import { openPdf, type PDFDocumentProxy } from './engine'
import type { Rect } from './model.ts'
import { freeCanvas, renderPage } from './render.ts'
import { pagesWithoutText } from './textLayer.ts'

interface Side { name: string; data: Uint8Array }
/** Rechteck als Anteil der Seite, wie angezeigt */
interface Box { x: number; y: number; w: number; h: number; kind: 'added' | 'removed' | 'changed' | 'at'; now: boolean }

const useStyles = makeStyles({
  root: { position: 'fixed', inset: 0, zIndex: 1050, display: 'flex', flexDirection: 'column', backgroundColor: tokens.colorNeutralBackground3, color: tokens.colorNeutralForeground1, outlineStyle: 'none' },
  top: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', padding: '4px 8px', paddingTop: 'calc(4px + env(safe-area-inset-top, 0px))', backgroundColor: tokens.colorNeutralBackground1, borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  body: { flex: 1, minHeight: 0, display: 'flex', '@media (max-width: 700px)': { flexDirection: 'column' } },
  list: { width: '300px', flexShrink: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '2px', padding: '8px', backgroundColor: tokens.colorNeutralBackground2, borderRight: `1px solid ${tokens.colorNeutralStroke2}`, '@media (max-width: 700px)': { width: 'auto', maxHeight: '30%', borderRight: 'none' } },
  row: { textAlign: 'left', border: 'none', background: 'transparent', color: 'inherit', font: 'inherit', fontSize: '13px', padding: '6px', borderRadius: tokens.borderRadiusMedium, cursor: 'pointer', overflowWrap: 'anywhere', ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover } },
  // Feste Höhe: Der Text wechselt, während Bilder verglichen werden
  looked: { minHeight: '32px', color: tokens.colorNeutralForeground2 },
  on: { backgroundColor: tokens.colorBrandBackground2 },
  panes: { flex: 1, minWidth: 0, minHeight: 0, overflow: 'auto', padding: '12px' },
  grid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', alignItems: 'start' },
  head: { fontSize: '12px', color: tokens.colorNeutralForeground2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginBottom: '4px' },
  page: { position: 'relative', backgroundColor: '#fff', boxShadow: tokens.shadow4, minHeight: '120px' },
  box: { position: 'absolute', pointerEvents: 'none', borderRadius: '2px' },
})
const COLOR = { added: '#107c10', removed: '#c50f1f', changed: '#bc4b09', at: '#616161' }
const kindText = (k: CmpChange['kind']) => k === 'added' ? t('cmp|Hinzugefügt') : k === 'removed' ? t('cmp|Entfernt') : t('cmp|Geändert')
const cut = (s: string) => s.length > 160 ? s.slice(0, 160) + ' …' : s

async function pixels(doc: PDFDocumentProxy, page0: number, opt: { dpi: number; maxPixels?: number }, signal: AbortSignal) {
  const r = await renderPage(await doc.getPage(page0 + 1), { maxPixels: 2.5e6, ...opt, hidden: true, read: true, signal })
  try { return { px: r.canvas.getContext('2d')!.getImageData(0, 0, r.width, r.height).data, w: r.width, h: r.height, dpi: r.dpi } } finally { freeCanvas(r.canvas) }
}
async function pagesOf(doc: PDFDocumentProxy, data: Uint8Array, signal: AbortSignal, tick: () => void): Promise<CmpPage[]> {
  const scans = await pagesWithoutText(data, { signal }).then(r => new Set([...r.pages, ...r.little]), e => { signal.throwIfAborted(); void e; return new Set<number>() })
  const out: CmpPage[] = []
  for (let i = 0; i < doc.numPages; i++) {
    signal.throwIfAborted()
    let items: CmpPage['items'] = [], fields: CmpPage['fields']
    try {
      const page = await doc.getPage(i + 1)
      try { items = cmpItems((await page.getTextContent()).items) } catch { /* beschädigte Seite: wie eine ohne Text */ }
      fields = cmpFields(await page.getAnnotations())
      page.cleanup()
    } catch { /* ohne Felder */ }
    const p: CmpPage = { items, fields, picture: scans.has(i) }
    if (!items.length) try { p.look = lookOf(await pixels(doc, i, { dpi: 20 }, signal)) } catch { signal.throwIfAborted() }
    out.push(p); tick()
  }
  return out
}
/** Rechtecke der Seite → Anteile des Bildes */
function toBoxes(rects: Rect[], m: number[], w: number, h: number): { x: number; y: number; w: number; h: number }[] {
  return rects.map(r => {
    const at = (x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]], [x1, y1] = at(r.x, r.y), [x2, y2] = at(r.x + r.w, r.y + r.h)
    return { x: Math.min(x1, x2) / w, y: Math.min(y1, y2) / h, w: Math.abs(x2 - x1) / w, h: Math.abs(y2 - y1) / h }
  })
}

function PagePane({ doc, page, name, boxes }: { doc: PDFDocumentProxy; page: number | undefined; name: string; boxes: (m: number[], w: number, h: number) => Box[] }) {
  const s = useStyles(), host = useRef<HTMLDivElement>(null), [size, setSize] = useState<{ m: number[]; w: number; h: number; page: number } | null>(null), [bad, setBad] = useState(false)
  useEffect(() => {
    setBad(false)
    if (page === undefined) return
    const c = new AbortController()
    let made: HTMLCanvasElement | null = null
    void (async () => {
      try {
        const r = await renderPage(await doc.getPage(page + 1), { dpi: 160, maxPixels: 6e6, hidden: true, signal: c.signal })
        if (c.signal.aborted) { freeCanvas(r.canvas); return }
        made = r.canvas
        r.canvas.style.cssText = 'display:block;width:100%;height:auto'
        host.current?.replaceChildren(r.canvas)
        setSize({ m: r.viewport.transform, w: r.width, h: r.height, page })
      } catch { if (!c.signal.aborted) setBad(true) }
    })()
    return () => { c.abort(); if (made) freeCanvas(made) }
  }, [doc, page])
  const list = size && size.page === page ? boxes(size.m, size.w, size.h) : []
  const first = useRef<HTMLDivElement>(null), mark = list.findIndex(b => b.now)
  useEffect(() => { first.current?.scrollIntoView({ block: 'center', inline: 'nearest' }) }, [mark, size, list[mark]?.x, list[mark]?.y]) // eslint-disable-line react-hooks/exhaustive-deps
  return <div style={{ minWidth: 0 }}>
    <div className={s.head} title={name}>{name}{page !== undefined ? ` · ${t('Seite {n}', { n: page + 1 })}` : ''}</div>
    {page === undefined ? <Text>{t('Keine entsprechende Seite')}</Text> : <div className={s.page}>
      <div ref={host} />
      {bad && <Text style={{ color: '#242424', padding: 12, display: 'block' }}>{t('Die Seite lässt sich nicht anzeigen.')}</Text>}
      {list.map((b, i) => <div key={i} ref={i === mark ? first : undefined} className={s.box} style={{
        top: `calc(${b.y * 100}% - 2px)`, height: `calc(${b.h * 100}% + 4px)`,
        ...(b.kind === 'at' ? { borderLeft: `3px solid ${COLOR.at}`, left: `calc(${(b.x + b.w) * 100}% + 1px)`, width: 0 } : { left: `calc(${b.x * 100}% - 2px)`, width: `calc(${b.w * 100}% + 4px)`, background: COLOR[b.kind] + (b.now ? '40' : '26'), outline: `${b.now ? 2 : 1}px ${b.kind === 'removed' ? 'dashed' : 'solid'} ${COLOR[b.kind]}` }),
      }} />)}
    </div>}
  </div>
}

export function CompareView({ left, right, onClose, errText }: { left: Side; right: Side; onClose: () => void; errText: (e: unknown) => string }) {
  const s = useStyles(), root = useRef<HTMLDivElement>(null)
  const [docs, setDocs] = useState<[PDFDocumentProxy, PDFDocumentProxy] | null>(null), [pages, setPages] = useState<[CmpPage[], CmpPage[]] | null>(null), [res, setRes] = useState<CmpResult | null>(null)
  const [busy, setBusy] = useState(t('Wird geladen …')), [err, setErr] = useState('')
  const [strict, setStrict] = useState(true), [punct, setPunct] = useState(true), [zoom, setZoom] = useState(100), [pair, setPair] = useState(0), [now, setNow] = useState(-1), [asPic, setAsPic] = useState(false)
  const [diffs, setDiffs] = useState<Map<number, CmpDiff>>(new Map())
  useHistoryClose(true, onClose)
  // Der Auswahldialog gibt den Fokus erst nach dem Öffnen dieser Ansicht zurück, an einen Knopf dahinter: Escape und Tab gehören aber dieser Ansicht
  useEffect(() => {
    const me = root.current, behind = me?.parentElement?.closest('[role=dialog]')
    me?.focus()
    const on = (e: FocusEvent) => { if (me && behind && e.target instanceof Node && behind.contains(e.target) && !me.contains(e.target)) me.focus() }
    document.addEventListener('focusin', on)
    return () => document.removeEventListener('focusin', on)
  }, [])
  useEffect(() => {
    const c = new AbortController(), opened: PDFDocumentProxy[] = []
    void (async () => {
      try {
        const got: PDFDocumentProxy[] = []
        for (const d of [left.data, right.data]) { const x = await openPdf(d); opened.push(x); got.push(x); c.signal.throwIfAborted() }
        const of = got[0].numPages + got[1].numPages
        let n = 0
        const tick = () => { n++; if (n % 5 === 0 || n === of) setBusy(t('Seite {n} von {of}', { n, of })) }
        const a = await pagesOf(got[0], left.data, c.signal, tick), b = await pagesOf(got[1], right.data, c.signal, tick)
        if (!c.signal.aborted) { setDocs([got[0], got[1]]); setPages([a, b]) }
      } catch (e) { if (!c.signal.aborted) { setErr(errText(e)); setBusy('') } }
    })()
    return () => { c.abort(); opened.forEach(d => void d.destroy()) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!pages) return
    const c = new AbortController()
    setBusy(t('Wird verglichen …'))
    comparePdf(pages[0], pages[1], { case: strict, punctuation: punct, signal: c.signal }).then(r => {
      if (c.signal.aborted) return
      setRes(r); setDiffs(new Map()); setNow(-1); setPair(i => Math.min(i, Math.max(0, r.pairs.length - 1))); setBusy('')
    }, e => { if (!c.signal.aborted) { setErr(errText(e)); setBusy('') } })
    return () => c.abort()
  }, [pages, strict, punct]) // eslint-disable-line react-hooks/exhaustive-deps

  const two = (x: CmpPair | undefined) => !!x && x.left !== undefined && x.right !== undefined
  const wants = (i: number) => !!res && two(res.pairs[i]) && (res.pairs[i].mode === 'picture' || asPic)
  // Bildvergleich: zuerst das gezeigte Paar, danach die übrigen der Reihe nach
  const open = res && docs ? [pair, ...res.pairs.keys()].find(i => wants(i) && !diffs.has(i)) : undefined
  useEffect(() => {
    if (open === undefined || !docs || !res) return
    const c = new AbortController(), x = res.pairs[open]
    void (async () => {
      let d: CmpDiff = 'bad'
      try {
        const a = await pixels(docs[0], x.left!, CMP_IMAGE, c.signal), b = await pixels(docs[1], x.right!, CMP_IMAGE, c.signal), r = imageDiff(a, b, { tolerance: CMP_IMAGE.tolerance })
        const part = (l: Rect[], w: number, h: number) => l.map(q => ({ x: q.x / w, y: q.y / h, w: q.w / w, h: q.h / h }))
        d = { left: part(r.rects, a.w, a.h), right: part(r.rectsB, b.w, b.h), low: cmpLow(Math.min(a.dpi, b.dpi)) }
      } catch { /* bleibt „nicht vergleichbar“ */ }
      if (!c.signal.aborted) setDiffs(m => new Map(m).set(open, d))
    })()
    return () => c.abort()
  }, [open, docs, res])

  const entries = useMemo(() => res ? cmpEntries(res, diffs) : [], [res, diffs])
  const waiting = res ? res.pairs.filter((_, i) => wants(i) && !diffs.has(i)).length : 0
  // Die Liste wächst noch, während Bilder verglichen werden: gemerkt wird der Eintrag, nicht seine Nummer
  const sel = useRef<CmpEntry | null>(null)
  const same = (a: CmpEntry | null, b: CmpEntry) => !!a && a.pair === b.pair && a.change === b.change
  const nowAt = now < 0 ? -1 : entries.findIndex(e => same(sel.current, e))
  const go = (i: number) => { const e = entries[i]; if (!e) return; sel.current = e; setNow(n => Math.abs(n) + 1); setPair(e.pair); root.current?.querySelector(`[data-row="${i}"]`)?.scrollIntoView({ block: 'nearest' }) }
  const p = res?.pairs[pair], cur = nowAt >= 0 ? entries[nowAt].change : undefined, shown = p && cmpShown(p, cur), diff = diffs.get(pair)
  // Liegt die gewählte Stelle rechts auf einer anderen Seite, gilt der Bildvergleich des Paars dort nicht
  const wantPic = !!p && (asPic || p.mode === 'picture') && two(p)
  // Eintrag „Bild weicht ab“ einer Textseite: zeigt die Bereiche auch, wenn der Schalter wieder aus ist
  const picEntry = nowAt >= 0 && !cur && !!diff && diff !== 'bad', pic = (wantPic || picEntry) && shown!.left === p!.left && shown!.right === p!.right
  const pageOf = (side: 0 | 1) => side ? shown?.right : shown?.left
  const boxes = (side: 0 | 1) => (m: number[], w: number, h: number): Box[] => {
    const page = pageOf(side)
    if (!res || page === undefined) return []
    const out: Box[] = pic && diff && diff !== 'bad' ? (side ? diff.right : diff.left).map((r, i) => ({ ...r, kind: 'changed' as const, now: picEntry && i === 0 })) : []
    for (const c of res.changes) {
      if (pic && c !== cur) continue
      const spot = side ? c.right : c.left, here = c.running ? (side ? c.running.right : c.running.left).includes(page) && spot?.page === page : spot?.page === page
      if (spot && here) out.push(...toBoxes(spot.rects, m, w, h).map((b, i) => ({ ...b, kind: c.kind, now: c === cur && i === 0 })))
      else if (!spot && c === cur && c.at?.page === page) out.push(...toBoxes(c.at.rects.slice(-1), m, w, h).map(b => ({ ...b, kind: 'at' as const, now: true })))
    }
    return out
  }
  const label = (x: Pick<CmpPair, 'left' | 'right'>) => x.left !== undefined && x.right !== undefined ? `${x.left + 1} ↔ ${x.right + 1}` : x.left !== undefined ? `${x.left + 1} ↔ –` : `– ↔ ${x.right! + 1}`
  const sum = res?.summary, scope = res && cmpScope(res, diffs)
  const looked = !scope || (!scope.picture && !scope.textOnly) ? '' : !scope.picture && !scope.open ? t('Nur Text verglichen, keine Bilder und Zeichnungen.') : scope.textOnly || scope.open ? t('Text verglichen, als Bild {n} von {of} Seiten.', { n: scope.picture, of: scope.picture + scope.textOnly + scope.open }) : t('Text und Bild verglichen.')
  return <div ref={root} tabIndex={-1} className={s.root} role="dialog" aria-label={t('PDFs vergleichen')} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); onClose() } else if ((e.ctrlKey || e.metaKey) && ['s', 'p'].includes(e.key.toLowerCase())) e.preventDefault() }}>
    <div className={s.top}>
      <Button appearance="subtle" icon={<ArrowLeft24Regular />} onClick={onClose}>{t('Zurück')}</Button>
      {res && <>
        <Button appearance="subtle" size="small" icon={<ChevronUp20Regular />} aria-label={t('Vorherige Änderung')} title={t('Vorherige Änderung')} disabled={!entries.length || nowAt === 0} onClick={() => go(nowAt < 0 ? entries.length - 1 : nowAt - 1)} />
        <Button appearance="subtle" size="small" icon={<ChevronDown20Regular />} aria-label={t('Nächste Änderung')} title={t('Nächste Änderung')} disabled={!entries.length || nowAt === entries.length - 1} onClick={() => go(nowAt + 1)} />
        <Dropdown size="small" aria-label={t('Seiten')} style={{ minWidth: 110 }} value={shown ? label(shown) : ''} selectedOptions={[String(pair)]} onOptionSelect={(_, d) => { if (d.optionValue) { setPair(Number(d.optionValue)); setNow(-1) } }}>
          {res.pairs.map((x, i) => <Option key={i} value={String(i)}>{label(x)}</Option>)}
        </Dropdown>
        <Dropdown size="small" aria-label={t('Zoom')} style={{ minWidth: 90 }} value={`${zoom} %`} selectedOptions={[String(zoom)]} onOptionSelect={(_, d) => d.optionValue && setZoom(Number(d.optionValue))}>{[50, 75, 100, 150, 200, 300].map(z => <Option key={z} value={String(z)}>{`${z} %`}</Option>)}</Dropdown>
        <Switch checked={strict} onChange={(_, d) => setStrict(d.checked)} label={t('Groß-/Kleinschreibung')} />
        <Switch checked={punct} onChange={(_, d) => setPunct(d.checked)} label={t('Satzzeichen')} />
        <Switch checked={wantPic || asPic} disabled={!asPic && (!two(p) || p?.mode === 'picture')} onChange={(_, d) => setAsPic(d.checked)} label={t('Als Bild vergleichen')} />
      </>}
      <span style={{ flex: 1 }} />
      <Text size={200} role="status">{busy || waiting > 0 ? <Spinner size="tiny" style={{ display: 'inline-flex', marginRight: 4 }} /> : null}{busy || (waiting ? waiting === 1 ? t('Bildvergleich: noch 1 Seite') : t('Bildvergleich: noch {n} Seiten', { n: waiting }) : '')}</Text>
    </div>
    <div className={s.body}>
      {res && <div className={s.list}>
        <Text weight="semibold">{entries.length || waiting ? t('Änderungen: {n}', { n: sum!.total + entries.filter(e => !e.change).length }) : sum!.pageNumbers ? t('Nur Seitenzahlen weichen ab') : t('Keine Unterschiede')}</Text>
        <Text size={200} className={s.looked}>{looked}</Text>
        {sum!.pageNumbers > 0 && <Text size={200}>{t('Abweichende Seitenzahlen sind nicht aufgeführt (Seiten: {n}).', { n: sum!.pageNumbers })}</Text>}
        {res.cut && <Text size={200}>{t('Angezeigt werden die ersten {n}.', { n: res.changes.length })}</Text>}
        {res.coarse && <Text size={200}>{t('Einzelne Bereiche sind nur grob verglichen.')}</Text>}
        {(sum!.garbled.left.length > 0 || sum!.garbled.right.length > 0) && <Text size={200}>{t('Einzelne Seiten haben keinen lesbaren Text und werden als Bild verglichen.')}</Text>}
        {entries.map((e, i) => {
          const x = res.pairs[e.pair], c = e.change
          return <button key={i} type="button" data-row={i} aria-current={i === nowAt} className={mergeClasses(s.row, i === nowAt && s.on)} onClick={() => go(i)}>
            <b style={{ color: c ? undefined : 'inherit' }}>{t('Seite {r}', { r: label(cmpShown(x, c)) })}</b>{' · '}
            {c ? <>{kindText(c.kind)}{c.running ? ` (${t('Kopf- oder Fußzeile')})` : c.field ? ` (${c.field === 'field' ? t('Formularfeld') : t('Anmerkung')})` : ''}<br />{c.left && <span style={{ textDecoration: 'line-through' }}>{cut(c.left.text)}</span>}{c.left && c.right && ' → '}{c.right && <span>{cut(c.right.text)}</span>}</>
              : x.state === 'added' ? t('Seite hinzugefügt') : x.state === 'removed' ? t('Seite entfernt') : x.moved ? t('Seite verschoben') : diffs.get(e.pair) === 'bad' ? t('Nicht vergleichbar') : t('Bild weicht ab')}
          </button>
        })}
        {/* Unter der Liste: Der Hinweis kommt erst mit dem Bildvergleich dazu */}
        {scope!.low > 0 && <Text size={200}>{t('Seiten größer als A3 werden mit geringerer Auflösung als Bild verglichen. Kleine Abweichungen können dort fehlen (Seiten: {n}).', { n: scope!.low })}</Text>}
      </div>}
      <div className={s.panes}>
        {err ? <Text role="alert" style={{ color: tokens.colorPaletteRedForeground1 }}>{err}</Text> : !res || !docs || !p ? <Spinner label={busy} /> :
          <div className={s.grid} style={{ width: `${zoom}%` }}>
            <PagePane doc={docs[0]} page={shown!.left} name={left.name} boxes={boxes(0)} />
            <PagePane doc={docs[1]} page={shown!.right} name={right.name} boxes={boxes(1)} />
          </div>}
      </div>
    </div>
  </div>
}
// [/feature:pdfconvert]
