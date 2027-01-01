// Namen der Tabelle: ansehen, ändern, anlegen und löschen. Tabellenbereiche aus Excel stehen mit in der Liste.
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Input, Text, makeStyles, tokens } from '@fluentui/react-components'
import { dialogWidth } from './dialogWidth'
import { Add20Regular, Delete20Regular, TagMultiple24Regular } from '@fluentui/react-icons'
import { useState } from 'react'
import { lang, t } from '../i18n'
import { RibbonButton } from '../shell/Ribbon'
import { boxName } from './grid.ts'
import { fromLocal, quoteSheet, refSpans, toLocal, writeRef } from './formula.ts'
import { findName, type Name, parsed, tabBox, validName } from './names.ts'
import { isTotal } from './rows.ts'
import type { Table } from './table.ts'
import type { GridControl } from './TableGrid'
import { useTones } from './tones.ts'
import { TableName } from './TableTools' // [feature:tableformat]

const useStyles = makeStyles({
  list: { display: 'flex', flexDirection: 'column', gap: '6px', height: 'min(46vh, 420px)', overflowY: 'auto', marginTop: '12px' },
  row: { display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 3fr) 32px', alignItems: 'center', gap: '8px' },
  name: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  add: { marginTop: '12px', paddingTop: '12px', borderTop: `1px solid ${tokens.colorNeutralStroke2}` },
  error: { minHeight: '20px', marginTop: '4px', color: tokens.colorPaletteRedForeground1 },
  input: { minWidth: 0, width: '100%' },
})

/** Eingabe in die gespeicherte Form: Bezüge fest und immer mit Blatt; null: nicht lesbar */
export function nameFormula(text: string, sheet: string): string | null {
  let f = fromLocal(text.trim().replace(/^=/, ''), lang)
  if (!f || !parsed(f)) return null
  for (const { from, to, ref } of refSpans(f, 'en').reverse()) {
    const end = (e: typeof ref.a) => ({ ...e, absCol: true, absRow: e.row != null })
    f = f.slice(0, from) + writeRef({ sheet: ref.sheet ?? sheet, a: end(ref.a), b: ref.b && end(ref.b) }) + f.slice(to)
  }
  return f
}
const usesOf = (t: Table): Map<string, number> => {
  const n = new Map<string, number>(), add = (f: string | undefined) => { if (f) for (const x of new Set(parsed(f)?.names.map(y => y.toLowerCase()))) n.set(x, (n.get(x) ?? 0) + 1) }
  for (const s of t.sheets) for (const c of Object.values(s.cells)) add(c.f)
  for (const x of Object.values(t.names ?? {})) add(x.f)
  return n
}

export function NamesButton({ g }: { g: GridControl }) {
  const tone = useTones(), [open, setOpen] = useState(false)
  return <>
    <RibbonButton icon={<TagMultiple24Regular style={{ color: tone.calc }} />} label={t('table|Namen')} onMouseDown={(e: React.MouseEvent) => e.preventDefault()} onClick={() => { g.commit(); setOpen(true) }} />
    {open && <NamesDialog g={g} onClose={() => { setOpen(false); setTimeout(g.focusGrid) }} />}
  </>
}
function NamesDialog({ g, onClose }: { g: GridControl; onClose: () => void }) {
  const s = useStyles(), { table, sheet, sel, box } = g, names = Object.entries(table.names ?? {}).sort((a, b) => a[0].localeCompare(b[0], lang))
  const here = `${quoteSheet(sheet.name)}!${boxName(box, sel.whole)}`
  const [name, setName] = useState(''), [text, setText] = useState(here), [find, setFind] = useState(''), [error, setError] = useState<string | null>(null), [draft, setDraft] = useState<Record<string, string>>({})
  const used = usesOf(table), shown = (k: string, n: Name) => { if (!n.cols) return toLocal(n.f, lang); const a = tabBox(table, k, isTotal); return a ? `${quoteSheet(a.sheet.name)}!${boxName(a.b)}` : toLocal(n.f, lang) }
  const badFormula = () => setError(t('Der Bezug oder Wert ist nicht lesbar.'))
  const add = () => {
    const k = name.trim()
    if (!validName(k)) { setError(t('Ein Name beginnt mit einem Buchstaben oder Unterstrich und enthält keine Leerzeichen. Er darf nicht wie eine Zelle heißen.')); return }
    if (findName(table.names, k) !== undefined) { setError(t('Diesen Namen gibt es schon.')); return }
    const f = nameFormula(text, sheet.name)
    if (!f) { badFormula(); return }
    g.apply([{ t: 'name', c: { [k]: { f } } }]); setName(''); setError(null)
  }
  const change = (k: string, n: Name) => {
    const x = draft[k]
    if (x === undefined) return
    const f = nameFormula(x, sheet.name)
    if (!f) { badFormula(); return }
    setDraft(({ [k]: _, ...rest }) => rest); setError(null)
    if (f !== n.f) g.apply([{ t: 'name', c: { [k]: { ...n, f } } }])
  }
  const list = names.filter(([k]) => k.toLowerCase().includes(find.trim().toLowerCase()))
  return <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
    <DialogSurface style={dialogWidth(620)}>
      <DialogBody>
        <DialogTitle>{t('table|Namen')}</DialogTitle>
        <DialogContent>
          {names.length > 8 && <Input className={s.input} value={find} placeholder={t('Suchen')} aria-label={t('Suchen')} onChange={(_, d) => setFind(d.value)} />}
          <div className={s.list}>
            {!list.length && <Text>{find ? t('Keine Treffer') : t('Noch keine Namen')}</Text>}
            {list.map(([k, n]) => { const count = used.get(k.toLowerCase()) ?? 0, info = count === 1 ? t('In einer Formel verwendet') : count ? t('In {n} Formeln verwendet', { n: count }) : t('Löschen')
              return <div key={k} className={s.row}>
                {/* [feature:tableformat] */}
                {n.cols && g.write && g.tabs.on ? <TableName key={k} g={g} name={k} wide /> : <div className={s.name}><Text weight="semibold" title={k}>{k}</Text>{n.cols && <Text size={200} block>{t('Tabellenbereich')}</Text>}</div>}
                {/* [feature:tableformat:else] */}
                {/* <div className={s.name}><Text weight="semibold" title={k}>{k}</Text>{n.cols && <Text size={200} block>{t('Tabellenbereich')}</Text>}</div> */}
                {/* [/feature:tableformat] */}
                <Input className={s.input} value={draft[k] ?? shown(k, n)} title={shown(k, n)} readOnly={!g.write || !!n.cols} aria-label={t('Bezug oder Wert von {name}', { name: k })} onChange={(_, d) => setDraft(x => ({ ...x, [k]: d.value }))} onBlur={() => change(k, n)} onKeyDown={e => { if (e.key === 'Enter') change(k, n) }} />
                {/* [feature:tableformat] */}
                {g.write && <Button appearance="subtle" icon={<Delete20Regular />} disabled={count > 0 || !!n.cols && g.tabs.on} title={n.cols && g.tabs.on ? t('Tabellenbereich') : info} aria-label={t('{name} löschen', { name: k })} onClick={() => g.apply([{ t: 'name', c: { [k]: null } }])} />}
                {/* [feature:tableformat:else] */}
                {/* {g.write && <Button appearance="subtle" icon={<Delete20Regular />} disabled={count > 0} title={info} aria-label={t('{name} löschen', { name: k })} onClick={() => g.apply([{ t: 'name', c: { [k]: null } }])} />} */}
                {/* [/feature:tableformat] */}
              </div> })}
          </div>
          {g.write && <div className={s.add}><div className={s.row}>
            <Input className={s.input} value={name} placeholder={t('table|Name')} aria-label={t('table|Name')} onChange={(_, d) => { setName(d.value); setError(null) }} onKeyDown={e => { if (e.key === 'Enter') add() }} />
            <Input className={s.input} value={text} placeholder={t('Bezug oder Wert')} aria-label={t('Bezug oder Wert')} onChange={(_, d) => { setText(d.value); setError(null) }} onKeyDown={e => { if (e.key === 'Enter') add() }} />
            <Button appearance="primary" icon={<Add20Regular />} title={t('Namen anlegen')} aria-label={t('Namen anlegen')} disabled={!name.trim()} onClick={add} />
          </div></div>}
          <Text size={200} block role="status" className={s.error}>{error}</Text>
        </DialogContent>
        <DialogActions><Button onClick={onClose}>{t('Schließen')}</Button></DialogActions>
      </DialogBody>
    </DialogSurface>
  </Dialog>
}
