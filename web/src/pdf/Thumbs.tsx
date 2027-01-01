// [feature:pdfedit]
// PDF-Editor: Seitenleiste mit Vorschaubildern; Seiten lassen sich wählen (Strg/Umschalt) und per Ziehen umsortieren.
import { tokens } from '@fluentui/react-components'
import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import type { PDFDocumentProxy } from './engine'
import { type PageRef } from './model.ts'
import { type Dim, turned } from './PageView'

const WIDTH = 120

function Thumb({ r, doc, dim }: { r: PageRef; doc?: PDFDocumentProxy; dim: Dim }) {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const io = new IntersectionObserver(es => setNear(es.some(e => e.isIntersecting)), { rootMargin: '400px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  useEffect(() => {
    const c = canvas.current
    if (!c) return
    if (!doc || !near) { c.width = c.height = 0; return }
    let alive = true, cancel: (() => void) | undefined
    void doc.getPage(r.page + 1).then(page => {
      if (!alive) return
      const base = page.getViewport({ scale: 1, rotation: (page.rotate + r.rot) % 360 }), dpr = Math.min(window.devicePixelRatio || 1, 2)
      const vp = page.getViewport({ scale: WIDTH / base.width * dpr, rotation: (page.rotate + r.rot) % 360 })
      c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height)
      const task = page.render({ canvas: c, viewport: vp })
      task.promise.catch(() => undefined)
      cancel = () => task.cancel()
    }).catch(() => undefined)
    return () => { alive = false; cancel?.() }
  }, [doc, r.page, r.rot, near])
  const d = turned(dim, r.rot)
  return <div ref={box} style={{ width: WIDTH, height: Math.round(WIDTH * d.h / d.w), background: '#fff', position: 'relative', boxShadow: '0 1px 3px rgba(0,0,0,.4)' }}><canvas ref={canvas} style={{ width: '100%', height: '100%', display: 'block' }} /></div>
}

export function Thumbs({ pages, docs, dims, current, chosen, write, onChoose, onGo, onMove }: {
  pages: PageRef[]; docs: PDFDocumentProxy[]; dims: Dim[][]; current: number; chosen: Set<string>; write: boolean
  onChoose: (id: string, how: 'one' | 'toggle' | 'range') => void; onGo: (i: number) => void; onMove: (ids: string[], to: number) => void
}) {
  const [over, setOver] = useState<{ i: number; after: boolean } | null>(null)
  const drag = useRef<string[]>([])
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => { list.current?.querySelector(`[data-thumb="${current}"]`)?.scrollIntoView({ block: 'nearest' }) }, [current])
  return (
    <div ref={list} style={{ width: WIDTH + 28, flexShrink: 0, overflowY: 'auto', padding: '8px 8px', display: 'flex', flexDirection: 'column', gap: 4, background: tokens.colorNeutralBackground2, borderRight: `1px solid ${tokens.colorNeutralStroke2}` }} aria-label={t('Seiten')}>
      {pages.map((r, i) => {
        const on = chosen.has(r.id)
        return (
          <div key={r.id} data-thumb={i} draggable={write} role="button" tabIndex={0} aria-label={t('Seite {n}', { n: i + 1 })} aria-pressed={on}
            onClick={e => { onChoose(r.id, e.shiftKey ? 'range' : e.ctrlKey || e.metaKey ? 'toggle' : 'one'); onGo(i) }}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onChoose(r.id, 'one'); onGo(i) } }}
            onDragStart={e => { drag.current = on ? pages.filter(p => chosen.has(p.id)).map(p => p.id) : [r.id]; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'pdf-pages') }}
            onDragOver={e => { if (!drag.current.length) return; e.preventDefault(); const b = e.currentTarget.getBoundingClientRect(); setOver({ i, after: e.clientY > b.top + b.height / 2 }) }}
            onDragEnd={() => { drag.current = []; setOver(null) }}
            onDrop={e => {
              e.preventDefault()
              const ids = drag.current, o = over
              drag.current = []; setOver(null)
              if (!ids.length || !o) return
              const ti = o.i + (o.after ? 1 : 0)
              onMove(ids, ti - pages.slice(0, ti).filter(p => ids.includes(p.id)).length)
            }}
            style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, padding: 6, borderRadius: 6, cursor: write ? 'grab' : 'pointer', userSelect: 'none',
              background: on ? tokens.colorBrandBackground2 : i === current ? tokens.colorNeutralBackground1Hover : 'transparent', outline: on ? `2px solid ${tokens.colorBrandStroke1}` : 'none',
              borderTop: over?.i === i && !over.after ? `3px solid ${tokens.colorBrandStroke1}` : '3px solid transparent', borderBottom: over?.i === i && over.after ? `3px solid ${tokens.colorBrandStroke1}` : '3px solid transparent' }}>
            <Thumb r={r} doc={docs[r.doc]} dim={dims[r.doc]?.[r.page] ?? dims[0]?.[0] ?? { w: 595, h: 842 }} />
            <span style={{ fontSize: 12 }}>{i + 1}</span>
          </div>
        )
      })}
    </div>
  )
}
// [/feature:pdfedit]
