import {
  Badge, Checkbox, Dropdown, MenuDivider, MenuItem, Option, SearchBox, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Text, tokens,
} from '@fluentui/react-components'
import { Delete20Regular, PersonAdd20Regular } from '@fluentui/react-icons'
import { useEffect, useMemo, useState } from 'react'
import { api, Collection, featureOn } from '../api'
import { useApp } from '../App'
import { fmtDate } from '../shell/hooks'
import { t } from '../i18n'
import { useSort } from '../shell/sort'
import { ContextMenu, askConfirm, useContextMenu } from '../shell/context'
import { RibbonActions, RibbonButton } from '../shell/Ribbon'
import { TableFrame } from '../shell/Table'

interface Recent { name?: string | null; address: string; count: number; last: string; inContacts: boolean }

/** Adressvorschlaege (zuletzt angeschrieben): loeschen oder ins Adressbuch uebernehmen - einzeln oder mehrere. */
export function RecentAddresses() {
  const { fail, notify } = useApp()
  const [list, setList] = useState<Recent[] | null>(null)
  const [books, setBooks] = useState<Collection[]>([])
  const [book, setBook] = useState<number | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [q, setQ] = useState('')
  // Rechtsklick (Kennung ctxall): wirkt auf die angehakten Adressen; außerhalb der Auswahl nur auf diese eine
  const menu = useContextMenu<string>()
  const ctxall = featureOn('ctxall')

  const load = () => api.get<Recent[]>('/api/pim/recent').then(setList).catch(fail)
  useEffect(() => {
    load()
    api.get<Collection[]>('/api/pim/collections/addressbooks').then(b => { setBooks(b); setBook(b[0]?.id ?? null) }).catch(() => {})
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase()
    return (list ?? []).filter(r => !term || r.address.toLowerCase().includes(term) || (r.name ?? '').toLowerCase().includes(term))
  }, [list, q])

  const { sorted, header } = useSort(shown, {
    name: r => r.name || r.address, address: r => r.address, count: r => r.count, last: r => Date.parse(r.last),
  })
  const allPicked = shown.length > 0 && shown.every(r => picked.includes(r.address))
  const toggle = (a: string) => setPicked(p => (p.includes(a) ? p.filter(x => x !== a) : [...p, a]))

  const remove = async () => {
    if (!await askConfirm('', picked.length === 1 ? t('1 Adresse aus den Vorschlägen entfernen? Kontakte bleiben unberührt.') : t('{n} Adressen aus den Vorschlägen entfernen? Kontakte bleiben unberührt.', { n: picked.length }))) return
    try { await api.post('/api/pim/recent/delete', { addresses: picked }); setPicked([]); load() } catch (e) { fail(e) }
  }
  const add = async () => {
    try {
      const r = await api.post('/api/pim/recent/add', { addresses: picked, book })
      notify(r.added === 1 ? t('1 Kontakt angelegt') : t('{n} Kontakte angelegt', { n: r.added }), picked.length > r.added ? t('Adressen, die schon im Adressbuch stehen, wurden übersprungen.') : undefined)
      setPicked([]); load()
    } catch (e) { fail(e) }
  }

  if (!list) return null
  return (
    <>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <SearchBox placeholder={t('Vorschläge durchsuchen')} value={q} onChange={(_, d) => setQ(d.value)} style={{ minWidth: 240 }} />
        <RibbonActions>
          <RibbonButton icon={<PersonAdd20Regular />} label={t('In Adressbuch übernehmen')} disabled={!picked.length || !book} onClick={add} />
          <RibbonButton icon={<Delete20Regular />} label={t('Löschen')} disabled={!picked.length} onClick={remove} />
        </RibbonActions>
        {books.length > 1 && (
          <Dropdown style={{ minWidth: 160 }} value={books.find(b => b.id === book)?.name ?? ''} selectedOptions={[String(book)]}
            onOptionSelect={(_, d) => setBook(Number(d.optionValue))}>
            {books.map(b => <Option key={b.id} value={String(b.id)}>{b.name}</Option>)}
          </Dropdown>
        )}
        {picked.length > 0 && <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>{t('{n} ausgewählt', { n: picked.length })}</Text>}
      </div>
        <TableFrame empty={list.length === 0 && t('Noch keine – sie entstehen beim Senden.')}>
        <Table size="small">
          <TableHeader>
            <TableRow>
              <TableHeaderCell style={{ width: 40 }}>
                <Checkbox checked={allPicked ? true : picked.length ? 'mixed' : false}
                  onChange={() => setPicked(allPicked ? [] : shown.map(r => r.address))} aria-label={t('Alle')} />
              </TableHeaderCell>
              <TableHeaderCell {...header('name')}>{t('Name')}</TableHeaderCell>
              <TableHeaderCell {...header('address')}>{t('Adresse')}</TableHeaderCell>
              <TableHeaderCell {...header('count')} style={{ width: 80 }}>{t('Anzahl')}</TableHeaderCell>
              <TableHeaderCell {...header('last')} style={{ width: 120 }}>{t('Zuletzt')}</TableHeaderCell>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.map(r => (
              <TableRow key={r.address} onClick={() => toggle(r.address)} style={{ cursor: 'pointer' }}
                onContextMenu={ctxall ? e => { if (!picked.includes(r.address)) setPicked([r.address]); menu.open(e, r.address) } : undefined}>
                <TableCell><Checkbox checked={picked.includes(r.address)} onChange={() => toggle(r.address)} onClick={e => e.stopPropagation()} /></TableCell>
                <TableCell>{r.name || '–'} {r.inContacts && <Badge size="small" appearance="tint" color="success">{t('Kontakt')}</Badge>}</TableCell>
                <TableCell>{r.address}</TableCell>
                <TableCell>{r.count}</TableCell>
                <TableCell>{fmtDate(r.last, false)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        </TableFrame>
      {menu.ctx && <ContextMenu at={menu.ctx.at} onClose={menu.close}>
        <MenuItem icon={<PersonAdd20Regular />} disabled={!picked.length || !book} onClick={add}>{t('In Adressbuch übernehmen')}</MenuItem>
        <MenuDivider />
        <MenuItem icon={<Delete20Regular />} disabled={!picked.length} onClick={remove}>{t('Löschen')}</MenuItem>
      </ContextMenu>}
    </>
  )
}
