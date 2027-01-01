// Aktuelle Werte im Tabelleneditor: Anzeige in der Kopfzeile, Liste der Änderungen, Befehle im Kontextmenü, Hinweis am Verknüpfungssymbol.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, MenuItem, Radio, RadioGroup, Spinner, Text, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { dialogWidth } from '../dialogWidth'
import { ArrowRight16Regular, ArrowSync20Regular, CheckmarkCircle16Regular, Info16Regular, LinkAdd20Regular, LockClosed20Regular, Pin20Regular } from '@fluentui/react-icons'
import { api } from '../../api'
import { useApp } from '../../App'
import { lang, t } from '../../i18n'
import { requestTresorOpen, tresorState } from '../../tresor/tresor'
import { boxOfSel, filled, keysOf, sizeOf } from '../grid.ts'
import { type Cell, type Link, type NumberFormat, show, type Table } from '../table.ts'
import type { GridControl } from '../TableGrid'
import { changed, check, type Fact, factsOf, type Found, headingOf, inBatches, linkable, linksByRow, type LiveCell, liveCells, liveKey, pickFact, rowLinks, setOps, askedKeys, stillLinked, unchecked } from './live.ts'

const useStyles = makeStyles({
  bar: { flexShrink: 0, whiteSpace: 'nowrap', fontWeight: 400, fontSize: '12px', minWidth: 0, '@media (max-width: 1100px)': { padding: '3px 6px' } },
  wide: { '@media (max-width: 1100px)': { display: 'none' } },
  few: { '@media (min-width: 1101px)': { display: 'none' } },
  alert: { fontWeight: 600, color: tokens.colorPaletteDarkOrangeForeground1, backgroundColor: tokens.colorPaletteDarkOrangeBackground1 },
  list: { display: 'flex', flexDirection: 'column' },
  row: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 12px', padding: '8px 0', borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  what: { flex: '1 1 180px', minWidth: 0, display: 'flex', flexDirection: 'column' },
  name: { overflowWrap: 'anywhere' },
  muted: { color: tokens.colorNeutralForeground3 },
  values: { display: 'flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' },
  old: { color: tokens.colorNeutralForeground3 },
  fresh: { fontWeight: 600 },
  head: { fontWeight: 600, marginTop: '16px' },
})

const EURO: NumberFormat = { k: 'cur', cur: 'EUR' }
const money = (v: Cell['v'], c?: Cell) => v === undefined || v === '' ? t('leer') : show(v, c?.s?.nf ?? EURO, lang)
const reason = (f: Found) => ({
  empty: t('Im Original ist kein Wert eingetragen'), gone: t('Original nicht mehr vorhanden oder nicht freigegeben'), foreign: t('Original eines anderen Benutzers'),
  locked: t('Tresor geschlossen'), error: t('Original zurzeit nicht erreichbar'), unknown: t('Original ohne aktuellen Wert'), ok: '',
})[f.state]
const factTitles = (): Record<Fact['name'], string[]> => ({
  amount: [t('Betrag'), 'Betrag', 'Amount'], price: [t('Kaufpreis'), 'Kaufpreis', 'Purchase price'], value: [t('Aktueller Wert'), 'Aktueller Wert', 'Current value'],
})

export interface LiveValues {
  /** Hinweis am Verknüpfungssymbol; tone: Farbe auf dem weißen Blatt */
  note: (c: Cell) => { text: string; tone: string } | null
  /** Zeilen im Kontextmenü zur Auswahl */
  menu: (g: GridControl) => JSX.Element | null
  /** Anzeige in der Kopfzeile samt Dialogen */
  bar: (g: GridControl) => JSX.Element | null
}

/** Werte mit „Aktueller Wert“ beim Öffnen prüfen. In der Tabelle ändert sich nur, was der Benutzer übernimmt. */
export function useLiveValues(table: Table, onNote: (text: string) => void): LiveValues {
  const s = useStyles()
  const { me } = useApp()
  const [found, setFound] = useState<Map<string, Found>>(() => new Map())
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [ask, setAsk] = useState<{ sheet: string; key: string; cell?: Cell; choices: { fact: Fact; link: Link }[] } | null>(null)
  const asked = useRef(new Set<string>()), alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const cells = useMemo(() => liveCells(table), [table])
  const run = async (links: Link[]) => {
    links.forEach(l => askedKeys(l).forEach(k => asked.current.add(k)))
    setBusy(true)
    // Der Abruf eines Tresor-Dokuments öffnet bei geschlossenem Tresor den Dialog „Tresor entsperren“. Beim Prüfen bleibt er zu.
    const shut = links.some(l => l.k === 'dms-vault') && !(await tresorState().catch(() => null))?.open
    const r = await check(links, me.id, url => shut && url.includes('area=tresor') ? Promise.reject({ status: 423 }) : api.get(url))
    if (!alive.current) return
    setFound(old => new Map([...old, ...r])); setBusy(false)
  }
  // Beim Öffnen, für neue Verknüpfungen und wenn ein anderer Benutzer einen neueren Wert übernommen hat. Das überholte Ergebnis wird nicht mehr angeboten.
  useEffect(() => {
    const fresh = unchecked(cells, asked.current, found)
    if (!fresh.length) return
    setFound(old => { const m = new Map(old); fresh.forEach(l => m.delete(liveKey(l))); return m })
    void run(fresh)
  }, [cells]) // eslint-disable-line react-hooks/exhaustive-deps
  const now = () => new Date().toISOString()
  const news = cells.filter(c => changed(c.cell, found.get(liveKey(c.link))))
  const off = cells.filter(c => { const f = found.get(liveKey(c.link)); return f && f.state !== 'ok' })
  const locked = off.some(c => found.get(liveKey(c.link))!.state === 'locked')

  const take = (g: GridControl, list: LiveCell[]) => {
    g.apply(setOps(list.map(c => { const f = found.get(liveKey(c.link)) as { value: number }; return { sheet: c.sheet, key: c.key, value: f.value, link: { ...c.link, at: now() } } })))
    onNote(list.length === 1 ? t('1 Wert übernommen') : t('{n} Werte übernommen', { n: list.length }))
  }
  const liveLink = (from: Link, f: Fact, own?: Link): Link => ({
    // Eine Stelle im Beleg bleibt an der Zelle
    k: from.k, id: f.id, mode: 'live', at: now(), ...(from.user ? { user: from.user } : {}), ...(from.name ? { name: from.name } : {}), ...(own?.page ? { page: own.page } : {}), ...(own?.box ? { box: own.box } : {}),
  })
  /** Vorhandene Zahlen bleiben stehen; nur eine leere Zelle bekommt den Wert gleich. */
  const connect = (g: GridControl, sheet: string, list: { key: string; cell?: Cell; fact: Fact; link: Link }[]) => {
    // Auch bereits geprüfte Originale neu lesen, sonst gälte ein älterer Stand
    list.forEach(x => asked.current.delete(liveKey(liveLink(x.link, x.fact))))
    const plain = list.filter(x => x.cell?.v === undefined && !x.cell?.s?.nf)
    g.apply([...setOps(list.map(x => ({ sheet, key: x.key, value: x.cell?.v === undefined ? x.fact.value : undefined, link: liveLink(x.link, x.fact, x.cell?.l) }))),
      ...(plain.length ? [{ t: 'style' as const, s: sheet, c: Object.fromEntries(plain.map(x => [x.key, { nf: EURO }])) }] : [])])
  }
  const start = async (g: GridControl, keys: string[]) => {
    const sh = g.sheetNow(), index = linksByRow(sh.cells), cache = new Map<string, Promise<Fact[]>>(), titles = factTitles()
    const facts = (l: Link) => cache.get(liveKey(l)) ?? cache.set(liveKey(l), factsOf(l, me.id, api.get)).get(liveKey(l))!
    const done: { key: string; cell?: Cell; fact: Fact; link: Link }[] = []
    let choices: { fact: Fact; link: Link }[] = []
    // Der Befehl gibt den Fokus kurz darauf ans Raster zurück; ein früher geöffneter Dialog verlöre ihn wieder
    const settled = new Promise(r => setTimeout(r, 150))
    try {
      await inBatches(keys, 6, async key => {
        const cell = sh.cells[key]
        const mine = (await Promise.all(rowLinks(sh.cells, key, index).map(async link => (await facts(link)).map(fact => ({ fact, link }))))).flat().filter((c, i, l) => l.findIndex(d => d.link.k === c.link.k && d.fact.id === c.fact.id) === i)
        const hit = pickFact(mine.map(c => c.fact), cell?.v, headingOf(sh.cells, key), titles)
        if (hit) done.push({ key, cell, fact: hit, link: mine.find(c => c.fact === hit)!.link })
        choices = mine
      })
    } catch { onNote(t('Das Original ist nicht erreichbar oder nicht mehr für dich freigegeben. Die Tabelle bleibt unverändert.')); return }
    // Während der Abfrage geänderte Zellen bleiben unberührt
    const ok = done.filter(x => { const c = g.sheetNow(); return c.id === sh.id && c.cells[x.key] === x.cell && stillLinked(c.cells, x.key, x.link) })
    if (ok.length) connect(g, sh.id, ok)
    if (keys.length === 1 && !done.length) { await settled; if (choices.length) setAsk({ sheet: sh.id, key: keys[0], cell: sh.cells[keys[0]], choices }); else onNote(t('Im Original ist kein Wert eingetragen.')) }
    else onNote(ok.length === keys.length ? (ok.length === 1 ? t('Aktueller Wert verknüpft') : t('{n} aktuelle Werte verknüpft', { n: ok.length })) : t('{n} von {m} Werten verknüpft. Die übrigen können einzeln verknüpft werden.', { n: ok.length, m: keys.length }))
  }

  const note: LiveValues['note'] = c => {
    if (c.l?.mode !== 'live') return null
    const f = found.get(liveKey(c.l))
    return !f ? null : f.state !== 'ok' ? { text: reason(f), tone: '#C4314B' } : changed(c, f) ? { text: t('Neuer Wert: {value}', { value: money(f.value, c) }), tone: '#B4560A' } : null
  }
  const menu: LiveValues['menu'] = g => {
    const sh = g.sheetNow(), b = boxOfSel(g.sel)
    const keys = sizeOf(b) === 1 ? keysOf(b) : filled(sh, b), index = linksByRow(sh.cells)
    const live = keys.filter(k => sh.cells[k]?.l?.mode === 'live')
    // Bei mehreren Zellen nur gefüllte: leere Zellen einer Markierung bleiben leer
    const free = keys.filter(k => linkable(sh.cells[k]) && (keys.length === 1 || sh.cells[k]?.v !== undefined) && rowLinks(sh.cells, k, index).length > 0).slice(0, 500)
    return !live.length && !free.length ? null : <>
      {free.length > 0 && <MenuItem icon={<LinkAdd20Regular />} onClick={g.act(() => void start(g, free))}>{t('Aktuellen Wert verknüpfen')}</MenuItem>}
      {live.length > 0 && <MenuItem icon={<Pin20Regular />} onClick={g.act(() => g.apply(setOps(live.map(k => ({ sheet: sh.id, key: k, link: { ...sh.cells[k].l!, mode: 'fixed', at: now() } })))))}>{t('Diesen Stand übernehmen')}</MenuItem>}
    </>
  }
  const place = (c: LiveCell) => table.sheets.length > 1 ? `${c.sheetName} · ${c.key}` : c.key
  const bar: LiveValues['bar'] = g => {
    if (!cells.length && !ask) return null
    const label = news.length ? news.length === 1 ? t('1 Wert hat sich geändert') : t('{n} Werte haben sich geändert', { n: news.length })
      : busy ? t('Werte werden geprüft …') : off.length ? off.length === 1 ? t('1 Wert nicht geprüft') : t('{n} Werte nicht geprüft', { n: off.length }) : t('Werte aktuell')
    const icon = busy ? <Spinner size="extra-tiny" /> : news.length ? <ArrowSync20Regular /> : off.length ? <Info16Regular /> : <CheckmarkCircle16Regular />
    const line = (c: LiveCell, right: JSX.Element) => <div key={c.sheet + c.key} className={s.row}>
      <div className={s.what}><Text className={s.name}>{c.link.name || t('Verknüpfung')}</Text><Text size={200} className={s.muted}>{place(c)}</Text></div>{right}
    </div>
    return <>
      {cells.length > 0 && <Button appearance="subtle" size="small" icon={icon} className={mergeClasses(s.bar, news.length > 0 && s.alert)} title={label} aria-label={label} onClick={() => setOpen(true)}><span className={s.wide}>{label}</span><span className={s.few}>{news.length || off.length || null}</span></Button>}
      {open && <Dialog open onOpenChange={(_, d) => { if (!d.open) setOpen(false) }}>
        <DialogSurface style={dialogWidth(620)}><DialogBody>
          <DialogTitle>{t('Aktuelle Werte')}</DialogTitle>
          <DialogContent>
            <Text>{news.length ? t('In den Originalen stehen neue Werte. Die Tabelle zeigt die bisherigen Werte, bis du die neuen übernimmst.') : busy ? t('Werte werden geprüft …') : off.length < cells.length ? t('Die geprüften Werte stimmen mit den Originalen überein.') : null}</Text>
            <div className={s.list}>
              {news.slice(0, 300).map(c => { const f = found.get(liveKey(c.link)) as { value: number }; return line(c, <>
                <span className={s.values}><span className={s.old}>{money(c.cell.v, c.cell)}</span><ArrowRight16Regular aria-label={t('neu')} /><span className={s.fresh}>{money(f.value, c.cell)}</span></span>
                {g.write && <Button size="small" onClick={() => take(g, [c])}>{t('Übernehmen')}</Button>}
              </>) })}
            </div>
            {off.length > 0 && <>
              <div className={s.head}>{t('Nicht geprüft')}</div>
              <Text size={200} className={s.muted}>{t('Diese Werte bleiben unverändert in der Tabelle.')}</Text>
              <div className={s.list}>{off.slice(0, 300).map(c => line(c, <Text size={200} className={s.muted}>{reason(found.get(liveKey(c.link))!)}</Text>))}</div>
            </>}
          </DialogContent>
          <DialogActions fluid>
            {locked && <Button icon={<LockClosed20Regular />} onClick={async () => { if (await requestTresorOpen()) void run(cells.map(c => c.link)) }}>{t('Tresor öffnen')}</Button>}
            <Button icon={<ArrowSync20Regular />} disabled={busy} onClick={() => void run(cells.map(c => c.link))}>{t('Erneut prüfen')}</Button>
            <Button onClick={() => setOpen(false)}>{t('Schließen')}</Button>
            {g.write && news.length > 0 && <Button appearance="primary" onClick={() => { take(g, news); if (!off.length) setOpen(false) }}>{t('table|Alle übernehmen')}</Button>}
          </DialogActions>
        </DialogBody></DialogSurface>
      </Dialog>}
      {ask && <AskFact choices={ask.choices} cell={ask.cell} onClose={() => setAsk(null)} onPick={c => { const now = g.sheetNow(); if (now.id === ask.sheet && now.cells[ask.key] === ask.cell && stillLinked(now.cells, ask.key, c.link)) connect(g, ask.sheet, [{ key: ask.key, cell: ask.cell, ...c }]); setAsk(null) }} />}
    </>
  }
  return { note, menu, bar }
}

/** Mehrere Werte kommen in Frage, oder der Betrag der Zelle passt zu keinem. */
function AskFact({ choices, cell, onPick, onClose }: { choices: { fact: Fact; link: Link }[]; cell?: Cell; onPick: (c: { fact: Fact; link: Link }) => void; onClose: () => void }) {
  const [at, setAt] = useState('0')
  const names = { amount: t('Betrag'), price: t('Kaufpreis'), value: t('Aktueller Wert') }
  return <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
    <DialogSurface style={dialogWidth(460)}><DialogBody>
      <DialogTitle>{t('Aktuellen Wert verknüpfen')}</DialogTitle>
      <DialogContent>
        <Text block>{cell?.v === undefined ? t('Der gewählte Wert wird in die Zelle eingetragen und mit dem Original verknüpft.') : t('Die Zelle enthält {value}. Dieser Wert bleibt stehen, bis du einen abweichenden Wert des Originals übernimmst.', { value: money(cell.v, cell) })}</Text>
        <RadioGroup value={at} onChange={(_, d) => setAt(d.value)}>
          {choices.map((c, i) => <Radio key={i} value={String(i)} label={[c.link.name, c.fact.hint, `${names[c.fact.name]}: ${money(c.fact.value)}`].filter(Boolean).join(' · ')} />)}
        </RadioGroup>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Abbrechen')}</Button>
        <Button appearance="primary" onClick={() => onPick(choices[Number(at)])}>{t('Verknüpfen')}</Button>
      </DialogActions>
    </DialogBody></DialogSurface>
  </Dialog>
}
