// [feature:pdfannot2]
// PDF-Editor: Unterschrift und Kürzel (zeichnen, tippen, Bild) und eigener Stempel aus einem Bild.
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Input, Switch, Tab, TabList, tokens } from '@fluentui/react-components'
import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n'

export interface Picture { data: string; ratio: number }

const loadImg = (url: string) => new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('image')); i.src = url })

/** Bilddatei als PNG/JPEG-Adresse, höchstens maxSide Pixel an der langen Seite */
export async function pictureOf(file: File, maxSide: number): Promise<Picture | null> {
  if (!/^image\/(png|jpeg)$/.test(file.type)) return null
  const url = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsDataURL(file) })
  const img = await loadImg(url), k = Math.min(1, maxSide / Math.max(img.width, img.height))
  if (k === 1) return { data: url, ratio: img.width / img.height }
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k))
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  return { data: c.toDataURL(file.type, 0.9), ratio: c.width / c.height }
}

/** Zuschneiden auf die gefüllten Pixel */
function trim(c: HTMLCanvasElement): Picture | null {
  const g = c.getContext('2d')!, d = g.getImageData(0, 0, c.width, c.height).data
  let x1 = c.width, y1 = c.height, x2 = -1, y2 = -1
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 8) { if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y }
  if (x2 < 0) return null
  const pad = 4, w = x2 - x1 + 1 + 2 * pad, h = y2 - y1 + 1 + 2 * pad
  const o = document.createElement('canvas'); o.width = w; o.height = h
  o.getContext('2d')!.drawImage(c, x1 - pad, y1 - pad, w, h, 0, 0, w, h)
  return { data: o.toDataURL('image/png'), ratio: w / h }
}

// Schreibschrift aus dem, was das Gerät mitbringt
export const SCRIPTS = [
  { id: 'a', css: "'Segoe Script','Brush Script MT','Lucida Handwriting','Apple Chancery',cursive" },
  { id: 'b', css: "'Lucida Handwriting','Snell Roundhand','Z003','URW Chancery L',cursive" },
  { id: 'c', css: "'Bradley Hand','Comic Sans MS','Segoe Print',cursive" },
]
const typed = (text: string, css: string): Picture | null => {
  const c = document.createElement('canvas'), size = 72
  c.width = Math.max(200, Math.ceil(text.length * size * 0.8)) + 40; c.height = size * 2
  const g = c.getContext('2d')!
  g.font = `italic ${size}px ${css}`; g.fillStyle = '#10205a'; g.textBaseline = 'middle'
  g.fillText(text, 20, size)
  return trim(c)
}

/** Dialog: Unterschrift oder Kürzel zeichnen, tippen oder als Bild laden */
export function SignDialog({ kind, keep = true, onClose, onUse }: { kind: 'sign' | 'initials'; /** „Für später merken“ anbieten */ keep?: boolean; onClose: () => void; onUse: (p: Picture, remember: boolean) => void }) {
  const [tab, setTab] = useState<'draw' | 'type' | 'image'>('draw')
  const [text, setText] = useState('')
  const [face, setFace] = useState(SCRIPTS[0].css)
  const [img, setImg] = useState<Picture | null>(null)
  const [drawn, setDrawn] = useState<Picture | null>(null)
  const [remember, setRemember] = useState(keep)
  const [err, setErr] = useState('')
  const canvas = useRef<HTMLCanvasElement>(null), last = useRef<[number, number] | null>(null)
  const title = kind === 'sign' ? t('Unterschrift') : t('Namenskürzel')
  const typedPic = text.trim() ? typed(text.trim(), face) : null
  const pic = tab === 'draw' ? drawn : tab === 'type' ? typedPic : img

  useEffect(() => { const c = canvas.current; if (c) c.getContext('2d')!.clearRect(0, 0, c.width, c.height); setDrawn(null) }, [tab])
  const pos = (e: React.PointerEvent) => { const c = canvas.current!, b = c.getBoundingClientRect(); return [(e.clientX - b.left) * c.width / b.width, (e.clientY - b.top) * c.height / b.height] as [number, number] }
  const down = (e: React.PointerEvent) => { (e.currentTarget as Element).setPointerCapture(e.pointerId); last.current = pos(e); line(last.current, last.current) }
  const line = (a: [number, number], b: [number, number]) => {
    const g = canvas.current!.getContext('2d')!
    g.strokeStyle = '#10205a'; g.lineWidth = 3.5; g.lineCap = 'round'; g.lineJoin = 'round'
    g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke()
  }
  const move = (e: React.PointerEvent) => { if (!last.current) return; const p = pos(e); line(last.current, p); last.current = p }
  const up = () => { if (!last.current) return; last.current = null; setDrawn(trim(canvas.current!)) }
  const clear = () => { canvas.current?.getContext('2d')!.clearRect(0, 0, 600, 200); setDrawn(null) }
  const pick = async (f?: File) => {
    if (!f) return
    setErr('')
    try { const p = await pictureOf(f, 600); if (p) setImg(p); else setErr(t('Nur PNG und JPEG')) } catch { setErr(t('Das Bild lässt sich nicht lesen.')) }
  }
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}><DialogSurface style={{ maxWidth: 560 }}><DialogBody>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <TabList selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as typeof tab)}>
          <Tab value="draw">{t('Zeichnen')}</Tab><Tab value="type">{t('Tippen')}</Tab><Tab value="image">{t('Bild')}</Tab>
        </TabList>
        <div style={{ marginTop: 10, minHeight: 200 }}>
          {tab === 'draw' && <div>
            <canvas ref={canvas} width={600} height={200} aria-label={title} onPointerDown={down} onPointerMove={move} onPointerUp={up}
              style={{ width: '100%', height: 'auto', aspectRatio: '3 / 1', background: '#fff', border: `1px solid ${tokens.colorNeutralStroke1}`, borderRadius: 6, touchAction: 'none', cursor: 'crosshair', display: 'block' }} />
            <Button appearance="subtle" size="small" onClick={clear} style={{ marginTop: 4 }}>{t('Löschen')}</Button>
          </div>}
          {tab === 'type' && <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Input value={text} autoFocus placeholder={kind === 'sign' ? t('Name') : t('Namenskürzel')} aria-label={title} onChange={(_, d) => setText(d.value)} />
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {SCRIPTS.map(f => <Button key={f.id} size="small" appearance={f.css === face ? 'primary' : 'secondary'} onClick={() => setFace(f.css)} style={{ fontFamily: f.css, fontStyle: 'italic' }}>{text.trim() || t('Beispiel')}</Button>)}
            </div>
            <div style={{ background: '#fff', border: `1px solid ${tokens.colorNeutralStroke1}`, borderRadius: 6, padding: 10, minHeight: 90, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {typedPic && <img src={typedPic.data} alt="" style={{ maxWidth: '100%', maxHeight: 120 }} />}
            </div>
          </div>}
          {tab === 'image' && <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start' }}>
            <input type="file" accept="image/png,image/jpeg" aria-label={t('Bild wählen')} onChange={e => void pick(e.target.files?.[0])} />
            {img && <div style={{ background: '#fff', border: `1px solid ${tokens.colorNeutralStroke1}`, borderRadius: 6, padding: 10 }}><img src={img.data} alt="" style={{ maxWidth: '100%', maxHeight: 140 }} /></div>}
            {err && <span style={{ color: tokens.colorPaletteRedForeground1 }}>{err}</span>}
          </div>}
        </div>
        {keep && <Switch checked={remember} onChange={(_, d) => setRemember(d.checked)} label={t('Für später merken')} style={{ marginTop: 6 }} />}
      </DialogContent>
      <DialogActions fluid>
        <Button onClick={onClose}>{t('Abbrechen')}</Button>
        <Button appearance="primary" disabled={!pic} onClick={() => pic && onUse(pic, remember)}>{t('Übernehmen')}</Button>
      </DialogActions>
    </DialogBody></DialogSurface></Dialog>
  )
}

/** Dialog: eigener Stempel aus einem Bild */
export function StampImageDialog({ onClose, onUse }: { onClose: () => void; onUse: (p: Picture) => void }) {
  const [img, setImg] = useState<Picture | null>(null)
  const [err, setErr] = useState('')
  const pick = async (f?: File) => {
    if (!f) return
    setErr('')
    try { const p = await pictureOf(f, 800); if (p) setImg(p); else setErr(t('Nur PNG und JPEG')) } catch { setErr(t('Das Bild lässt sich nicht lesen.')) }
  }
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}><DialogSurface style={{ maxWidth: 440 }}><DialogBody>
      <DialogTitle>{t('Eigener Stempel')}</DialogTitle>
      <DialogContent>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start' }}>
          <input type="file" accept="image/png,image/jpeg" aria-label={t('Bild wählen')} onChange={e => void pick(e.target.files?.[0])} />
          {img && <div style={{ background: '#fff', border: `1px solid ${tokens.colorNeutralStroke1}`, borderRadius: 6, padding: 10 }}><img src={img.data} alt="" style={{ maxWidth: '100%', maxHeight: 160 }} /></div>}
          {err && <span style={{ color: tokens.colorPaletteRedForeground1 }}>{err}</span>}
        </div>
      </DialogContent>
      <DialogActions fluid>
        <Button onClick={onClose}>{t('Abbrechen')}</Button>
        <Button appearance="primary" disabled={!img} onClick={() => img && onUse(img)}>{t('Übernehmen')}</Button>
      </DialogActions>
    </DialogBody></DialogSurface></Dialog>
  )
}
// [/feature:pdfannot2]
