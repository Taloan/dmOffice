import { AdminCards, AdminHeading } from '../admin/AdminHeading'
import { Button, Input, MenuDivider, MenuItem, MenuItemCheckbox, MenuList, Switch, Text, Tooltip, makeStyles, tokens } from '@fluentui/react-components'
import { Add20Regular, ArrowUndo20Regular, Delete16Regular, Save20Regular, Settings20Regular, TagDismiss20Regular, ArrowUp16Regular, ArrowDown16Regular } from '@fluentui/react-icons'
import { RibbonActions, RibbonButton } from '../shell/Ribbon'
import { TableFrame } from '../shell/Table'
import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { useAutoSave } from '../settings/autosave' // [feature:savemode]

/** Kategorie: auf dem Mailserver ein IMAP-Tag (key), hier Name und Farbe. */
/** smart: lernt (neue Mails bekommen sie automatisch); preset: mitgelieferte Kategorie mit Voreinstellung */
/** quiet: neue Mails dieser Kategorie melden nicht (wenn alle ihre Kategorien so stehen) */
export interface MailCategory { key: string; name: string; color: string; smart?: boolean; preset?: string | null; quiet?: boolean }

// Einmal laden, fuer alle Stellen (Liste, Menue, Lesebereich, Einstellungen)
let cache: MailCategory[] | null = null
let loading: Promise<MailCategory[]> | null = null
const listeners = new Set<(c: MailCategory[]) => void>()

// Mitgelieferte Kategorien (Server: Categories.Defaults und SmartInbox.BuiltIn) heißen auf dem Server deutsch. Solange der
// Name unverändert ist, zeigt die Oberfläche ihn in ihrer Sprache und schreibt beim Speichern den deutschen Namen zurück.
// Erkannt am Schlüssel; die lernenden zusätzlich an der Voreinstellung (falls der Schlüssel beim Anlegen schon vergeben war).
const builtIn = (): [string, string | null, string, string][] => [
  ['dm_wichtig', null, 'Wichtig', t('mailcat|Wichtig')], ['dm_rechnung', null, 'Rechnung', t('mailcat|Rechnung')],
  ['dm_spaeter', null, 'Später', t('mailcat|Später')], ['dm_privat', null, 'Privat', t('mailcat|Privat')],
  ['dm_arbeit', null, 'Arbeit', t('mailcat|Arbeit')], ['dm_familie', null, 'Familie', t('mailcat|Familie')],
  ['dm_bestellungen', 'orders', 'Bestellungen & Rechnungen', t('Bestellungen & Rechnungen')], ['dm_reisen', 'travel', 'Reisen', t('Reisen')],
  ['dm_vertraege', 'contracts', 'Verträge & Konten', t('Verträge & Konten')], ['dm_newsletter', 'newsletter', 'Newsletter', t('Newsletter')],
  ['dm_sozial', 'social', 'Soziale Netzwerke', t('Soziale Netzwerke')], ['dm_benachrichtigungen', 'notify', 'Benachrichtigungen', t('Benachrichtigungen')],
]
const rename = (list: MailCategory[], from: 2 | 3, to: 2 | 3) => {
  const b = builtIn()
  return list.map(c => {
    const m = b.find(x => (x[0] === c.key || x[1] != null && x[1] === c.preset) && x[from] === c.name)
    return m ? { ...c, name: m[to] } : c
  })
}
const shown = (list: MailCategory[]) => rename(list, 2, 3)
const stored = (list: MailCategory[]) => rename(list, 3, 2)

function load() {
  loading ??= api.get<MailCategory[]>('/api/settings/categories').then(shown).then(c => { cache = c; listeners.forEach(l => l(c)); return c })
    .catch(() => { loading = null; return [] })
  return loading
}

/** Kategorien, einmal geladen (für Stellen außerhalb von React, etwa den Hinweis bei neuer Mail). */
export const loadCategories = () => cache ? Promise.resolve(cache) : load()

/** Keine Benachrichtigung: Die Mail trägt Kategorien, und alle stehen auf „ohne Benachrichtigung“ (wie Categories.Silenced auf dem Server). */
export const silenced = (cats: MailCategory[], keywords: string[] | undefined) => {
  const kw = new Set((keywords ?? []).map(k => k.toLowerCase()))
  const mine = cats.filter(c => kw.has(c.key.toLowerCase()))
  return mine.length > 0 && mine.every(c => c.quiet)
}

export async function saveCategories(list: MailCategory[]) {
  const saved = shown(await api.put<MailCategory[]>('/api/settings/categories', stored(list)))
  cache = saved
  listeners.forEach(l => l(saved))
  return saved
}

export function useCategories(): MailCategory[] {
  const [cats, setCats] = useState<MailCategory[]>(cache ?? [])
  useEffect(() => {
    listeners.add(setCats)
    if (!cache) load()
    return () => { listeners.delete(setCats) }
  }, [])
  return cats
}

/** Farbe fuer Schrift auf dem Farbfeld - hell oder dunkel, je nach Helligkeit. */
export function textOn(hex: string) {
  const n = parseInt(hex.slice(1), 16)
  const l = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)
  return l > 150 ? '#1b1b1b' : '#ffffff'
}

const useStyles = makeStyles({
  chip: {
    fontSize: '11px', lineHeight: '16px', padding: '0 6px', borderRadius: '8px', whiteSpace: 'nowrap', flexShrink: 0,
    overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '120px',
  },
  dot: { width: '12px', height: '12px', borderRadius: '3px', display: 'inline-block', flexShrink: 0 },
  // Schmale Fenster: Schalter und Knöpfe rutschen in die nächste Zeile statt abgeschnitten zu werden
  row: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', rowGap: '4px' },
  swatch: { width: '32px', height: '32px', padding: 0, border: `1px solid ${tokens.colorNeutralStroke1}`, borderRadius: '4px', cursor: 'pointer', backgroundColor: 'transparent' },
  key: { color: tokens.colorNeutralForeground3, fontFamily: 'Consolas, monospace', fontSize: '12px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  // Kategorien als Tabelle: feste Spalten statt umbrechender Zeilen, bei schmalem Fenster scrollt die Tabelle
  grid: { display: 'grid', gridTemplateColumns: '60px minmax(200px, 300px) minmax(120px, 1fr) max-content max-content max-content', columnGap: '12px', alignItems: 'center', minWidth: '680px' },
  cell: { display: 'contents' },
  headCell: { padding: '8px 0', fontWeight: tokens.fontWeightSemibold },
  bodyRow: { display: 'contents' },
  pad: { paddingLeft: '12px' },
  line: { gridColumn: '1 / -1', height: '1px', backgroundColor: tokens.colorNeutralStroke2 },
  actions: { display: 'flex', gap: '2px', paddingRight: '8px' },
})

export function CategoryDot({ color }: { color: string }) {
  const s = useStyles()
  return <span className={s.dot} style={{ backgroundColor: color }} />
}

/** Farbige Kaertchen einer Mail. Unbekannte Tags (z. B. von anderem Rechner) erscheinen grau mit ihrem Namen. */
/** onRemove: Klick auf einen Badge nimmt die Kategorie von der Mail (Liste, Lesebereich). */
export function CategoryChips({ keywords, compact, onRemove }: { keywords?: string[]; compact?: boolean; onRemove?: (key: string) => void }) {
  const s = useStyles()
  const cats = useCategories()
  if (!keywords?.length) return null
  return <>
    {keywords.map(k => {
      const c = cats.find(x => x.key === k)
      if (!c && !k.startsWith('dm_')) return null
      const color = c?.color ?? '#8a8886'
      const name = c?.name ?? k.slice(3)
      return compact
        ? <Tooltip key={k} content={name} relationship="label"><span className={s.dot} style={{ backgroundColor: color, width: 10, height: 10 }} /></Tooltip>
        : <span key={k} className={s.chip} style={{ backgroundColor: color, color: textOn(color), cursor: onRemove ? 'pointer' : undefined }}
            title={onRemove ? t('{name} – klicken entfernt die Kategorie (bei Auswahl von allen ausgewählten)', { name }) : name}
            onClick={onRemove ? e => { e.stopPropagation(); onRemove(k) } : undefined}>{name}</span>
    })}
  </>
}

/** Eintraege fuer ein Kategorisieren-Menue: Haken, wenn alle gewaehlten Mails die Kategorie tragen. */
export function CategoryMenuList({ selectedKeywords, onToggle, onClear }: {
  selectedKeywords: string[][]
  onToggle: (key: string, on: boolean) => void
  onClear: () => void
}) {
  const cats = useCategories()
  const all = (k: string) => selectedKeywords.length > 0 && selectedKeywords.every(list => list.includes(k))
  const checked = cats.filter(c => all(c.key)).map(c => c.key)
  const anything = selectedKeywords.some(l => l.some(k => k.startsWith('dm_')))
  return (
    <MenuList checkedValues={{ cat: checked }}>
      {cats.length === 0 && <MenuItem disabled>{t('Keine Kategorien')}</MenuItem>}
      {cats.map(c => (
        <MenuItemCheckbox key={c.key} name="cat" value={c.key} icon={<CategoryDot color={c.color} />}
          onClick={() => onToggle(c.key, !all(c.key))}>{c.name}</MenuItemCheckbox>
      ))}
      <MenuDivider />
      <MenuItem icon={<TagDismiss20Regular />} disabled={!anything} onClick={onClear}>{t('Alle Kategorien löschen')}</MenuItem>
      <MenuItem icon={<Settings20Regular />} onClick={() => { location.hash = '#/settings/categories' }}>{t('Kategorien verwalten …')}</MenuItem>
    </MenuList>
  )
}

const palette = ['#D13438', '#CA5010', '#C19C00', '#13A10E', '#00B7C3', '#0F6CBD', '#8764B8', '#E3008C', '#8A8886', '#4F6BED']

/** Einstellungen -> E-Mail -> Kategorien */
export function CategorySettings() {
  const s = useStyles()
  const { fail, notify } = useApp()
  const cats = useCategories()
  const [list, setList] = useState<MailCategory[]>(cats)
  const [dirty, setDirty] = useState(false)
  useEffect(() => { if (!dirty) setList(cats) }, [cats, dirty])

  const change = (next: MailCategory[]) => { setList(next); setDirty(true) }
  const update = (i: number, p: Partial<MailCategory>) => change(list.map((c, j) => j === i ? { ...c, ...p } : c))
  const swap = (i: number, j: number) => { const n = [...list]; [n[i], n[j]] = [n[j], n[i]]; change(n) }
  // [feature:savemode]
  // Kennung savemode: speichert von selbst (Namen und Farbe beim Verlassen des Felds, alles andere sofort)
  // Während des Speicherns weitergetippt: Eingabe bleibt stehen (neue Kategorien bekommen nur ihren Schlüssel) und wird danach gespeichert
  const listNow = useRef(list)
  listNow.current = list
  const auto = useAutoSave(list, dirty, async () => {
    const sent = list
    try {
      const saved = await saveCategories(sent)
      if (listNow.current === sent) setDirty(false)
      else if (saved.length === sent.length) setList(cur => cur.map((c, i) => !c.key && sent[i] && !sent[i].key && saved[i]?.key ? { ...c, key: saved[i].key } : c))
      return true
    } catch (e) { fail(e); return false }
  })
  // [feature:savemode:else]
  // const auto = false
  // [/feature:savemode]

  return (
    <AdminCards style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <AdminHeading first>{t('Kategorien')}</AdminHeading>
      <TableFrame>
        <div className={s.grid}>
          <div className="dm-thead" style={{ display: 'contents' }}>
            <span className={`${s.headCell} ${s.pad}`}>{t('Farbe')}</span>
            <span className={s.headCell}>{t('Name')}</span>
            <span className={s.headCell} title={t('IMAP-Tag auf dem Mailserver')}>{t('IMAP-Tag')}</span>
            <Tooltip content={t('Neue Mails bekommen diese Kategorie automatisch. Setzen und Entfernen von Hand trainiert sie.')} relationship="description">
              <span className={s.headCell}>{t('Lernt')}</span>
            </Tooltip>
            <Tooltip content={t('Neue Mails mit dieser Kategorie lösen eine Benachrichtigung aus. Hat eine Mail mehrere Kategorien, reicht eine mit Benachrichtigung.')} relationship="description">
              <span className={s.headCell}>{t('Benachrichtigen')}</span>
            </Tooltip>
            <span />
          </div>
          {list.map((c, i) => (
            <div key={i} className={s.bodyRow}>
              <div className={s.line} />
              <label className={`${s.swatch}`} style={{ backgroundColor: c.color, marginLeft: 12, marginBlock: 6 }}>
                <input type="color" value={c.color} onChange={e => update(i, { color: e.target.value })} style={{ opacity: 0, width: 0, height: 0 }} />
              </label>
              <Input value={c.name} onChange={(_, d) => update(i, { name: d.value })} aria-label={t('Name')} />
              <span className={s.key} title={t('IMAP-Tag auf dem Mailserver')}>{c.key || t('(neu)')}</span>
              <Switch checked={!!c.smart} aria-label={t('Lernt')} onChange={(_, d) => update(i, { smart: d.checked })} />
              <Switch checked={!c.quiet} aria-label={t('Benachrichtigen')} onChange={(_, d) => update(i, { quiet: !d.checked })} />
              <div className={s.actions}>
                <Button size="small" appearance="subtle" icon={<ArrowUp16Regular />} disabled={i === 0} onClick={() => swap(i, i - 1)} aria-label={t('Nach oben')} />
                <Button size="small" appearance="subtle" icon={<ArrowDown16Regular />} disabled={i === list.length - 1} onClick={() => swap(i, i + 1)} aria-label={t('Nach unten')} />
                <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => change(list.filter((_, j) => j !== i))} aria-label={t('Entfernen')} />
              </div>
            </div>
          ))}
        </div>
      </TableFrame>
      <RibbonActions>
        <RibbonButton primary icon={<Add20Regular />} label={t('Neue Kategorie')} onClick={() => change([...list, { key: '', name: t('Neue Kategorie'), color: palette[list.length % palette.length] }])} />
        {!auto && <RibbonButton icon={<Save20Regular />} label={t('Speichern')} disabled={!dirty} onClick={async () => {
          try { await saveCategories(list); setDirty(false); notify(t('Kategorien gespeichert')) } catch (e) { fail(e) }
        }} />}
        {!auto && <RibbonButton icon={<ArrowUndo20Regular />} label={t('Verwerfen')} disabled={!dirty} onClick={() => { setList(cats); setDirty(false) }} />}
      </RibbonActions>
      <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
        {t('Umbenennen und Umfärben ändert nur die Anzeige – das Tag auf dem Server bleibt, die Mails behalten ihre Kategorie.')}{' '}
        {t('Eine entfernte Kategorie bleibt an den Mails stehen und erscheint dann grau.')}
      </Text>
    </AdminCards>
  )
}
