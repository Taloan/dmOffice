// [feature:tableformat]
// Dialoge zu Tabellen: anlegen, Größe ändern, Duplikate entfernen. Hinweise stehen an einer festen Stelle, damit sich nichts verschiebt.
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, SearchBox, Text, makeStyles, tokens } from '@fluentui/react-components'
import { dialogWidth } from './dialogWidth'
import { useEffect, useRef, useState } from 'react'
import { lang, t } from '../i18n'
import { keyOf } from './formula.ts'
import { type Box, boxName, boxOfSel, readPlace, sizeOf } from './grid.ts'
import { mergesOf } from './merge.ts'
import { show, type Table, type Values } from './table.ts'
import { blocked, refused, resizeOps, WHY } from './tabOps.ts'
import type { TabSpot } from './tabRows.ts'

const useStyles = makeStyles({
  form: { display: 'flex', flexDirection: 'column', gap: '6px' },
  note: { minHeight: '40px', fontSize: '13px', lineHeight: '20px', color: tokens.colorNeutralForeground2 }, bad: { color: tokens.colorPaletteRedForeground1 },
  list: { height: 'min(300px, 44vh)', overflowY: 'auto', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, marginTop: '6px' },
  bar: { display: 'flex', alignItems: 'center', gap: '6px', minHeight: '32px' },
  actions: { '@media (max-width: 640px)': { display: 'grid', gridTemplateColumns: '1fr 1fr' } },
})
/** So viele Zellen darf eine neue Tabelle umfassen */
const MOST = 2000000
/** Bereich aus einer Eingabe wie A1:D20; null: nicht lesbar */
const readRange = (s: string): Box | null => { const x = readPlace(s.trim().replace(/^=/, '').replace(/\$/g, '')); return x && !x.whole ? boxOfSel(x) : null }

function Frame({ title, ok, label, onOk, onClose, ready, children }: { /** Eingabetaste führt gleich aus */ ready?: boolean; title: string; ok: boolean; label: string; onOk: () => void; onClose: () => void; children: React.ReactNode }) {
  const s = useStyles(), main = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (!ready) return; const id = window.setTimeout(() => main.current?.focus(), 30); return () => window.clearTimeout(id) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}><DialogSurface style={dialogWidth(420)}>
    <form onSubmit={e => { e.preventDefault(); if (ok) onOk() }} onKeyDown={e => { if (e.key !== 'Escape' && e.key !== 'Tab') e.stopPropagation() }}><DialogBody>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent><div className={s.form}>{children}</div></DialogContent>
      <DialogActions className={s.actions} fluid><Button type="button" onClick={onClose}>{t('Abbrechen')}</Button><Button ref={main} type="submit" appearance="primary" disabled={!ok}>{label}</Button></DialogActions>
    </DialogBody></form>
  </DialogSurface></Dialog>
}
interface Common { table: Table; values: Values; onClose: () => void }

export function CreateDialog({ table, values, sheet, start, onOk, onClose }: Common & { sheet: string; start: { box: Box; head: boolean }; onOk: (box: Box, head: boolean) => void }) {
  const s = useStyles(), [text, setText] = useState(boxName(start.box)), [head, setHead] = useState(start.head), sh = table.sheets.find(x => x.id === sheet)!, box = readRange(text)
  const why = !box ? t('Ein Bereich hat die Form A1:D20.') : sizeOf(box) > MOST ? t('Der Bereich ist zu groß.') : (w => w && t(WHY[w]))(blocked(table, values, sh, box))
  const merged = !why && box && mergesOf(sh).list.some(m => m.r1 <= box.r2 && m.r2 >= box.r1 && m.c1 <= box.c2 && m.c2 >= box.c1)
  return <Frame title={t('Tabelle erstellen')} label={t('Erstellen')} ok={!why} onOk={() => onOk(box!, head)} onClose={onClose}>
    <Field label={t('range|Bereich')}><Input value={text} spellCheck={false} autoComplete="off" onChange={(_, d) => setText(d.value)} onFocus={e => e.currentTarget.select()} /></Field>
    <Checkbox style={{ marginLeft: -8 }} label={t('Tabelle hat Überschriften')} checked={head} onChange={(_, d) => setHead(!!d.checked)} />
    <div role="status" className={s.note}>{why ? <span className={s.bad}>{why}</span> : merged ? t('Verbundene Zellen im Bereich werden aufgelöst.') : null}</div>
  </Frame>
}
export function SizeDialog({ table, values, tab, onOk, onClose }: Common & { tab: TabSpot; onOk: (box: Box) => void }) {
  const s = useStyles(), [text, setText] = useState(boxName(tab.box)), box = readRange(text), r = box && sizeOf(box) <= MOST ? resizeOps(table, values, tab.name, box) : null
  const why = !box ? t('Ein Bereich hat die Form A1:D20.') : !r ? t('Der Bereich ist zu groß.') : refused(r) ? t(WHY[r.why]) : null
  return <Frame title={t('Tabellengröße ändern')} label={t('Übernehmen')} ok={!why} onOk={() => onOk(box!)} onClose={onClose}>
    <Field label={t('range|Bereich')}><Input value={text} spellCheck={false} autoComplete="off" onChange={(_, d) => setText(d.value)} onFocus={e => e.currentTarget.select()} /></Field>
    <div role="status" className={s.note}>{why ? <span className={s.bad}>{why}</span> : r && !refused(r) && r.merged ? t('Verbundene Zellen im Bereich werden aufgelöst.') : tab.head >= 0 ? t('Die Überschriften bleiben in derselben Zeile.') : null}</div>
  </Frame>
}
export function DuplicatesDialog({ values, tab, onOk, onClose }: Common & { tab: TabSpot; onOk: (cols: number[]) => void }) {
  const s = useStyles(), all = Array.from({ length: tab.box.c2 - tab.box.c1 + 1 }, (_, i) => tab.box.c1 + i), [off, setOff] = useState(new Set<number>()), [find, setFind] = useState(''), w = find.trim().toLowerCase()
  const name = (c: number) => { const v = tab.head >= 0 ? values[tab.sheet.id]?.get(keyOf(tab.head, c)) : null; return v != null && v !== '' ? show(v, undefined, lang) : tab.n.cols![c - tab.box.c1] }
  const shown = all.filter(c => !w || name(c).toLowerCase().includes(w)), on = all.filter(c => !off.has(c))
  const flip = (l: number[], x: boolean) => setOff(o => { const n = new Set(o); for (const c of l) if (x) n.delete(c); else n.add(c); return n })
  return <Frame title={t('Duplikate entfernen')} ready label={t('Entfernen')} ok={on.length > 0} onOk={() => onOk(on)} onClose={onClose}>
    <Text size={300}>{t('Verglichen werden die Werte in diesen Spalten. Die erste Zeile bleibt jeweils stehen.')}</Text>
    <div className={s.bar}>{all.length >= 12 && <SearchBox style={{ flex: 1, minWidth: 0 }} placeholder={t('Spalte suchen')} aria-label={t('Spalte suchen')} value={find} onChange={(_, d) => setFind(d.value)} />}
      <Button type="button" size="small" appearance="subtle" onClick={() => flip(shown, true)}>{t('Alle')}</Button><Button type="button" size="small" appearance="subtle" onClick={() => flip(shown, false)}>{t('Keine')}</Button></div>
    <div className={s.list} style={all.length < 12 ? { height: 'auto', maxHeight: 'min(360px, 44vh)' } : undefined}>{shown.map(c => <div key={c}><Checkbox label={name(c)} checked={!off.has(c)} onChange={(_, d) => flip([c], !!d.checked)} /></div>)}</div>
  </Frame>
}
// [/feature:tableformat]
