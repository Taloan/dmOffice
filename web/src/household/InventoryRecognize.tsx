// Inventar, Vorschläge aus Fotos (Kennung hhitemsai, docs/inventar-konzept.md Stufe 3): die KI liest Fotos des Gegenstands, seines
// Typenschilds oder eines Kaufbelegs und schlägt Angaben vor. Leere Felder füllt der neue Gegenstand gleich, alles andere bestätigt der
// Benutzer einzeln - nichts wird still überschrieben.
import {
  Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, ProgressBar, makeStyles, tokens,
} from '@fluentui/react-components'
import { Checkmark16Regular, Circle16Regular } from '@fluentui/react-icons'
import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { fmtDay, fmtMoney } from './model'
import { InvItem, Meta, Property, Unit, invCategoryName, invUrl } from './inventory'

/** Vorschlag des Servers (POST …/inventory/recognize). Category: vorhandene Kategorie; newCategory: Name für eine neue. Price in Cent. */
export interface Suggestion {
  name: string; category: string | null; newCategory: string | null; manufacturer: string; model: string; serial: string
  properties: Property[]; price: number | null; bought: string | null; merchant: string
}

/** Höchstens so viele Fotos je Anfrage (wie der Server). */
export const MAX_PHOTOS = 4
export const isPhotoName = (name: string) => /\.(jpe?g|png|webp|heic|heif|gif|bmp|tiff?)$/i.test(name)

const useStyles = makeStyles({
  steps: { display: 'flex', flexDirection: 'column', gap: '8px', minWidth: 0 },
  step: { display: 'flex', alignItems: 'center', gap: '8px' },
  waiting: { color: tokens.colorNeutralForeground3 },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  rows: { display: 'flex', flexDirection: 'column', minWidth: 0, maxHeight: '56vh', overflowY: 'auto' },
  row: {
    display: 'grid', gridTemplateColumns: '32px minmax(0, 1fr) minmax(0, 1.4fr) minmax(0, 1.4fr)', gap: '8px', alignItems: 'center',
    padding: '6px 4px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, overflowWrap: 'anywhere',
    '@media (max-width: 600px)': { gridTemplateColumns: '32px minmax(0, 1fr)', '& > :nth-child(n+3)': { gridColumn: '2' } },
  },
  head: { fontWeight: tokens.fontWeightSemibold },
  old: { color: tokens.colorNeutralForeground3 },
})

/**
 * Großes Foto vor dem Senden verkleinern (die KI braucht nicht mehr, und es geht schneller über die Leitung). Was der Browser nicht
 * lesen kann (etwa HEIC), geht unverändert; der Server verkleinert dann.
 */
async function shrink(file: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, 2048 / Math.max(bmp.width, bmp.height))
    if (scale === 1 && file.size < 3 * 1024 * 1024) { bmp.close(); return file }
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bmp.width * scale)
    canvas.height = Math.round(bmp.height * scale)
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
    bmp.close()
    return await new Promise<Blob>(ok => canvas.toBlob(b => ok(b ?? file), 'image/jpeg', 0.9))
  } catch { return file }
}

type Source = { files: File[] } | { paths: string[] } | { item: number; links: number[] }

/** Eine Angabe zum Übernehmen: bisher, Vorschlag und was das Übernehmen tut. */
interface Row { key: string; label: string; now: string; proposed: string; empty: boolean; apply: () => void | Promise<void> }

/**
 * Vorschläge holen und übernehmen. auto (neuer Gegenstand): leere Felder werden gleich gefüllt; nur abweichende Angaben und eine neue
 * Kategorie kommen zum Bestätigen. Sonst zeigt die Liste alle Vorschläge, leere Felder sind vorausgewählt.
 */
export function useRecognize({ hid, meta, item, unit, setItem, setUnit, onMeta }: {
  hid: number; meta: Meta | null; item: InvItem; unit: Unit | null
  setItem: (f: (i: InvItem) => InvItem) => void; setUnit: (f: (u: Unit) => Unit) => void; onMeta: () => Promise<unknown>
}) {
  const s = useStyles()
  const { fail } = useApp()
  const [step, setStep] = useState<0 | 1 | 2 | null>(null)
  const [seconds, setSeconds] = useState(0)
  const [rows, setRows] = useState<Row[] | null>(null)
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [none, setNone] = useState(false)
  const run = useRef(0)

  useEffect(() => {
    if (step !== 1) return
    const start = Date.now()
    setSeconds(0)
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 500)
    return () => clearInterval(timer)
  }, [step])

  const ask = async (source: Source): Promise<Suggestion> => {
    const url = invUrl(hid)
    if ('item' in source) { setStep(1); return api.post<Suggestion>(`${url}/items/${source.item}/recognize`, { links: source.links }) }
    const form = new FormData()
    if ('files' in source) for (const f of source.files) form.append('file', await shrink(f), f.name)
    else for (const p of source.paths) form.append('path', p)
    setStep(1)
    return api.form<Suggestion>(`${url}/recognize`, form)
  }

  const build = (sg: Suggestion): Row[] => {
    const list: Row[] = []
    const add = (key: string, label: string, now: string, proposed: string, apply: () => void | Promise<void>) => {
      if (!proposed || now.trim().toLocaleLowerCase() === proposed.trim().toLocaleLowerCase()) return
      list.push({ key, label, now, proposed, empty: !now.trim(), apply })
    }
    add('name', t('Name'), item.name, sg.name, () => setItem(i => ({ ...i, name: sg.name })))
    if (sg.category) add('category', t('Kategorie'), item.category ? invCategoryName(meta?.categories ?? [], item.category) : '',
      invCategoryName(meta?.categories ?? [], sg.category), () => setItem(i => ({ ...i, category: sg.category })))
    else if (sg.newCategory) {
      const name = sg.newCategory
      add('category', t('Kategorie'), item.category ? invCategoryName(meta?.categories ?? [], item.category) : '', t('„{name}“ (neue Kategorie)', { name }), async () => {
        const id = (await api.post<{ id: string }>(`${invUrl(hid)}/categories`, { name })).id
        await onMeta()
        setItem(i => ({ ...i, category: id }))
      })
    }
    add('manufacturer', t('Hersteller'), item.manufacturer, sg.manufacturer, () => setItem(i => ({ ...i, manufacturer: sg.manufacturer })))
    add('model', t('Modell'), item.model, sg.model, () => setItem(i => ({ ...i, model: sg.model })))
    for (const p of sg.properties) {
      const had = item.properties.find(x => x.name.trim().toLocaleLowerCase() === p.name.trim().toLocaleLowerCase())
      add('prop:' + p.name, t('Eigenschaft „{name}“', { name: p.name }), had?.value ?? '', p.value, () => setItem(i => {
        const at = i.properties.findIndex(x => x.name.trim().toLocaleLowerCase() === p.name.trim().toLocaleLowerCase())
        // Leere Zeile, die der Benutzer schon angelegt hat, wird gefüllt statt verdoppelt
        return { ...i, properties: at >= 0 ? i.properties.map((x, n) => n === at ? { ...x, value: p.value } : x) : [...i.properties.filter(x => x.name.trim() || x.value.trim()), p] }
      }))
    }
    // Angaben zum Exemplar nur, wenn es genau eines gibt (bei mehreren gehören sie zu einem bestimmten Stück)
    if (unit) {
      add('serial', t('Seriennummer'), unit.serial, sg.serial, () => setUnit(u => ({ ...u, serial: sg.serial })))
      if (sg.price != null) add('price', t('Kaufpreis'), unit.price != null ? fmtMoney(unit.price) : '', fmtMoney(sg.price), () => setUnit(u => ({ ...u, price: sg.price })))
      if (sg.bought) add('bought', t('Kaufdatum'), fmtDay(unit.bought), fmtDay(sg.bought), () => setUnit(u => ({ ...u, bought: sg.bought })))
      add('merchant', t('Händler'), unit.merchant, sg.merchant, () => setUnit(u => ({ ...u, merchant: sg.merchant })))
    }
    return list
  }

  /** Vorschläge holen; die Rückgabe sagt, ob etwas erkannt wurde. */
  const start = async (source: Source, auto: boolean): Promise<boolean> => {
    const mine = ++run.current
    setStep(0)
    try {
      const sg = await ask(source)
      if (run.current !== mine) return false
      setStep(2)
      const list = build(sg)
      if (!list.length) { setNone(true); return false }
      // Neuer Gegenstand: leere Felder gleich füllen (eine neue Kategorie wird erst nach Bestätigung angelegt)
      const direct = auto ? list.filter(r => r.empty && !(r.key === 'category' && !sg.category)) : []
      for (const r of direct) await r.apply()
      const rest = list.filter(r => !direct.includes(r))
      if (rest.length) { setChosen(new Set(rest.filter(r => r.empty).map(r => r.key))); setRows(rest) }
      return true
    } catch (e) {
      if (run.current === mine) fail(e)
      return false
    } finally {
      if (run.current === mine) setStep(null)
    }
  }

  const take = async () => {
    try { for (const r of rows!.filter(x => chosen.has(x.key))) await r.apply() } catch (e) { fail(e) }
    setRows(null)
  }
  const toggle = (key: string, on: boolean) => setChosen(c => { const n = new Set(c); if (on) n.add(key); else n.delete(key); return n })

  const label = (n: 0 | 1 | 2, text: string) => <div className={s.step}>
    {step != null && step > n ? <Checkmark16Regular /> : <Circle16Regular className={step === n ? undefined : s.waiting} />}
    <span className={step != null && step < n ? s.waiting : undefined}>{text}</span>
  </div>

  // Ein einziger Dialog für Fortschritt, Auswahl und Hinweis: zwei Dialoge nacheinander ließen den Gegenstand-Dialog
  // für Hilfsmittel wie Bildschirmleser verborgen zurück
  const close = () => { setRows(null); setNone(false) }
  const element = <Dialog open={step != null || !!rows || none} modalType={step != null ? 'alert' : 'modal'}
    onOpenChange={(_, d) => { if (!d.open && step == null) close() }}>
    <DialogSurface style={rows && step == null ? { maxWidth: 760, width: '96vw' } : { maxWidth: 480 }}>
      <DialogBody>
        <DialogTitle>{t('Vorschläge aus Fotos')}</DialogTitle>
        {step != null ? <>
          <DialogContent>
            <div className={s.steps}>
              {label(0, t('Fotos werden vorbereitet'))}
              {label(1, t('Die KI wertet die Fotos aus'))}
              {/* Die Dauer hängt vom KI-Dienst ab: der Balken nähert sich dem Ende, die Sekunden zeigen, dass es weitergeht */}
              <ProgressBar value={step === 0 ? 0.05 : step === 2 ? 1 : 0.1 + 0.8 * (1 - Math.exp(-seconds / 15))} />
              {step === 1 && <div className={s.muted}>{t('{n} Sekunden', { n: seconds })}</div>}
              {label(2, t('Vorschläge werden eingetragen'))}
            </div>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => { run.current++; setStep(null) }}>{t('Abbrechen')}</Button>
          </DialogActions>
        </> : rows ? <>
          <DialogContent>
            <div className={s.steps}>
              <div>{t('Ausgewählte Vorschläge werden in die Felder übernommen. Leere Felder sind vorausgewählt.')}</div>
              <div className={s.rows}>
                <div className={`${s.row} ${s.head}`}>
                  <Checkbox aria-label={t('Alle auswählen')} checked={chosen.size === rows.length ? true : chosen.size ? 'mixed' : false}
                    onChange={(_, d) => setChosen(d.checked ? new Set(rows.map(r => r.key)) : new Set())} />
                  <span>{t('Feld')}</span><span>{t('Bisher')}</span><span>{t('Vorschlag')}</span>
                </div>
                {rows.map(r => <label key={r.key} className={s.row}>
                  <Checkbox checked={chosen.has(r.key)} onChange={(_, d) => toggle(r.key, !!d.checked)} />
                  <span>{r.label}</span>
                  <span className={s.old}>{r.now || t('leer')}</span>
                  <span>{r.proposed}</span>
                </label>)}
              </div>
            </div>
          </DialogContent>
          <DialogActions>
            <Button appearance="primary" disabled={!chosen.size} onClick={take}>{t('Übernehmen')}</Button>
            <Button onClick={close}>{t('Abbrechen')}</Button>
          </DialogActions>
        </> : <>
          <DialogContent>{t('Die KI hat auf den Fotos keine weiteren Angaben erkannt. Fotos vom Typenschild oder vom Kaufbeleg können weitere Angaben enthalten.')}</DialogContent>
          <DialogActions><Button appearance="primary" onClick={close}>{t('OK')}</Button></DialogActions>
        </>}
      </DialogBody>
    </DialogSurface>
  </Dialog>

  return { start, busy: step != null, element }
}
