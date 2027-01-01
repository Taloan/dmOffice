// Haushaltskasse (Kennung household, 2.2, docs/haushalt-konzept.md 1): Haushalt als Gruppe von Benutzern, Buchungen mit Zahler und Empfänger,
// Bon übernehmen, wiederkehrende Buchungen, Bankkonten der Mitglieder, Auswertung mit Haushaltssaldo. Aufbau wie Finanzen: Menüband, Abschnittsleiste, Tabellen.
import {
  Dialog, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Menu, MenuDivider, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger,
  Select, Spinner, makeStyles, mergeClasses, tokens,
} from '@fluentui/react-components'
import {
  Add20Regular, ArrowRepeatAll20Regular, Attach20Regular, ArrowSync20Regular, BuildingShop20Regular, DataBarVertical20Regular,
  Delete20Regular, DocumentArrowUp20Regular, DoorArrowRight20Regular, Edit20Regular, FolderOpen20Regular, HomeMoney20Regular,
  Mail20Regular, Open20Regular, PanelLeft20Regular, People20Regular, PersonAdd20Regular, PersonDelete20Regular, ReceiptAdd20Regular,
  ReceiptMoney20Regular, Rename20Regular, Checkmark20Regular, Dismiss20Regular, Tag20Regular, ReceiptSearch20Regular, ArrowClockwise20Regular,
  Box20Regular, Grid20Regular, TextBulletListLtr20Regular, // [feature:hhitems]
} from '@fluentui/react-icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, featureOn, q } from '../api'
import { useFilePreview } from '../files/FilePreview'
import { useApp } from '../App'
import { t, tError } from '../i18n'
import { locale } from '../i18n' // [feature:dmtable]
import { AdminCol, AdminTable, pickCol } from '../admin/AdminTable'
import { askChoice, askConfirm, askText } from '../shell/context'
import { AblagePicker } from '../shell/AblagePicker'
import { FilterSelect } from '../shell/FilterSelect'
import { ListHead } from '../shell/ListHead'
import { SidePane, useIsMobile } from '../shell/mobile'
import { pressable, useNavStyles } from '../shell/nav'
import { MobileRibbonRow, Ribbon, RibbonButton, RibbonDisplayMenu, RibbonDivider, RibbonFrame, RibbonTabs, useSidePane } from '../shell/Ribbon'
import { EmptyState } from '../shell/EmptyState'
import {
  ActionSlot, EntryDialog, EntryTab, InviteDialog, PageActions, RECEIPT_ACCEPT, RecurringDialog, cameraFolders, categoryItems, entryReceiptUrl, isPdfName, isReceiptName,
  newRecurring, receiptName, uploadReceipt,
} from './HouseholdDialogs'
import { forgetHouseholds } from './ToHousehold'
import { InventoryPage } from './InventoryPage' // [feature:hhitems]
import { ItemSlot } from './InventoryRecord' // [feature:hhitems]
import { InvTreePick, InventoryTrees } from './InventoryTrees' // [feature:hhitems]
import type { Category } from './model' // [feature:hhitems]
import {
  Brief, Entry, HOME, Household, Invite, Item, Member, Party, Pending, Period, ReceiptInfo, Recurring, Report, ScanAnswer, Settings, categoryName, effect, fmtDay, fmtMoney,
  pendingOriginLabel, pendingStateLabel,
  inReceipts, intervalText, iso, merchantMatch, kindLabel, paymentLabel, periodLabel, periodRange, partyName, sourceLabel, today,
} from './model'
import { openAsTable, tableSourcesOn } from '../office/sources/open' // [feature:dmtable]
import { Table20Regular } from '@fluentui/react-icons' // [feature:dmtable]

/** Hinweis auf fehlende Bausteine (Texterkennung) zeigen; in dmOffice Desktop fehlt der Teil ohne Hinweis. */
let showMissing = () => true


const useStyles = makeStyles({
  outer: { display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, minHeight: 0, backgroundColor: tokens.colorNeutralBackground1 },
  root: { display: 'flex', flex: 1, minWidth: 0, minHeight: 0 },
  side: { borderRight: `1px solid ${tokens.colorNeutralStroke2}`, backgroundColor: tokens.colorNeutralBackground2, flexShrink: 0 },
  main: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 },
  page: { display: 'flex', flexDirection: 'column', gap: '10px', padding: '12px', minHeight: 0, overflow: 'auto', flex: 1 },
  filters: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'end' },
  status: {
    display: 'flex', flexWrap: 'wrap', gap: '4px 18px', padding: '5px 12px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2,
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`, backgroundColor: tokens.colorNeutralBackground2, minHeight: '28px', boxSizing: 'border-box', alignItems: 'center',
  },
  empty: { margin: 'auto', maxWidth: '460px', textAlign: 'center', color: tokens.colorNeutralForeground2, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px', padding: '24px' },
  num: { textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
  pos: { color: tokens.colorPaletteGreenForeground1 },
  neg: { color: tokens.colorPaletteRedForeground1 },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  saldo: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end', padding: '0 10px', lineHeight: 1.2, fontWeight: tokens.fontWeightSemibold, whiteSpace: 'nowrap' },
  saldoLabel: { fontSize: tokens.fontSizeBase100, color: tokens.colorNeutralForeground3, fontWeight: tokens.fontWeightRegular },
  tiles: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: '10px' },
  tile: { padding: '10px 12px', borderRadius: tokens.borderRadiusMedium, border: `1px solid ${tokens.colorNeutralStroke2}`, backgroundColor: tokens.colorNeutralBackground1 },
  tileLabel: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  tileValue: { fontSize: tokens.fontSizeBase500, fontWeight: tokens.fontWeightSemibold, fontVariantNumeric: 'tabular-nums' },
  charts: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '16px' },
  chart: { padding: '10px 12px', borderRadius: tokens.borderRadiusMedium, border: `1px solid ${tokens.colorNeutralStroke2}` },
  chartTitle: { fontWeight: tokens.fontWeightSemibold, marginBottom: '8px' },
  bar: { display: 'grid', gridTemplateColumns: 'minmax(90px, 38%) 1fr 90px', gap: '8px', alignItems: 'center', fontSize: tokens.fontSizeBase200, minHeight: '22px' },
  barName: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  barTrack: { height: '12px', borderRadius: '2px', backgroundColor: tokens.colorNeutralBackground3, overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: tokens.colorBrandBackground, borderRadius: '2px' },
  cols: { display: 'flex', alignItems: 'flex-end', gap: '6px', height: '160px', padding: '4px 0', borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  col: { flex: 1, minWidth: '10px', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'stretch', height: '100%' },
  colFill: { backgroundColor: tokens.colorBrandBackground, borderRadius: '2px 2px 0 0', minHeight: '1px' },
  colLabels: { display: 'flex', gap: '6px', fontSize: tokens.fontSizeBase100, color: tokens.colorNeutralForeground3, '& > *': { flex: 1, minWidth: '10px', textAlign: 'center', overflow: 'hidden' } },
  invite: { maxWidth: '560px', display: 'flex', flexDirection: 'column', gap: '8px' },
  dropping: { outline: `2px dashed ${tokens.colorBrandStroke1}`, outlineOffset: '-6px', backgroundColor: tokens.colorBrandBackground2 },
})

type Page = 'entries' | 'pending' | 'recurring' | 'bank' | 'report' | 'members' | 'categories' | 'merchants' | `invite:${number}`
  | 'inventory' // [feature:hhitems]

// [feature:hhitems]
const INV_VIEW_KEY = 'dmoffice.household.inventory.view'
const readInvView = (): 'list' | 'tiles' => { try { return localStorage.getItem(INV_VIEW_KEY) === 'tiles' ? 'tiles' : 'list' } catch { return 'list' } }
// [/feature:hhitems]
const CUR_KEY = 'dmoffice.household.current'
const readCur = () => { try { return Number(localStorage.getItem(CUR_KEY)) || null } catch { return null } }
const saveCur = (id: number | null) => { try { if (id) localStorage.setItem(CUR_KEY, String(id)); else localStorage.removeItem(CUR_KEY) } catch { /* nur für jetzt */ } }

/** Kategorie eines Händlers: eigene Einstellung, sonst die mitgelieferte (wie HouseholdStore.MerchantCategory). */
const merchantCategory = (settings: Settings, merchant: string | null | undefined): string | null => merchantMatch(settings, merchant)?.category ?? null

export default function HouseholdView() {
  const s = useStyles()
  const nv = useNavStyles()
  const { fail, notify } = useApp()
  const mobile = useIsMobile()
  const [paneOpen, togglePane, closePane] = useSidePane('household')
  const [list, setList] = useState<{ households: Household[]; invites: Invite[] } | null>(null)
  const [cur, setCurState] = useState<number | null>(readCur)
  const [page, setPage] = useState<Page>('entries')
  const [tab, setTab] = useState<'start' | 'household' | 'view' | 'item'>('start')
  const [settings, setSettings] = useState<Settings | null>(null)
  const [stamp, setStamp] = useState(0)
  const [slot, setSlot] = useState<HTMLDivElement | null>(null)
  const [inviting, setInviting] = useState(false)
  const [pendingCount, setPendingCount] = useState(0)
  const setCur = (id: number | null) => { setCurState(id); saveCur(id) }
  // [feature:hhitems]
  const [invView, setInvView] = useState(readInvView)
  const [invTree, setInvTree] = useState<InvTreePick | null>(null)
  const [invOpen, setInvOpen] = useState<number | null>(null) // [feature:hhitems]
  const [invVersion, setInvVersion] = useState(0)
  // Orte oder Kategorien wurden im Baum geändert: Liste und offene Akte laden nach
  const [invSync, setInvSync] = useState(0)
  // Offene Inventarakte: Reiter „Gegenstand“ im Menüband, Rückfrage bei offenen Änderungen vor dem Wechsel
  const [invRecord, setInvRecord] = useState(false)
  const [itemSlot, setItemSlot] = useState<HTMLDivElement | null>(null)
  const invGuard = useRef<(() => Promise<boolean>) | null>(null)
  const leaveRecord = async () => !invGuard.current || await invGuard.current()
  const showInv = (v: 'list' | 'tiles') => { setInvView(v); try { localStorage.setItem(INV_VIEW_KEY, v) } catch { /* nur für jetzt */ } }
  // [/feature:hhitems]

  const [target, setTarget] = useState<{ hid: number; page: 'entries' | 'recurring'; id: number } | null>(null) // [feature:dmtable]
  const load = () => api.get<{ households: Household[]; invites: Invite[] }>('/api/household').then(l => {
    forgetHouseholds()
    setList(l)
    if (!l.households.some(h => h.id === cur)) setCur(l.households[0]?.id ?? null)
  }).catch(fail)
  useEffect(() => { load() }, [stamp]) // eslint-disable-line react-hooks/exhaustive-deps
  const h = list?.households.find(x => x.id === cur) ?? null
  const loadSettings = () => { if (h) api.get<Settings>(`/api/household/${h.id}/settings`).then(setSettings).catch(fail) }
  useEffect(() => { setSettings(null); loadSettings() }, [h?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const categoriesChanged = () => {
    loadSettings()
    setInvVersion(x => x + 1) // [feature:hhitems]
  }
  // Anzahl der Belege in der Inbox für die Abschnittsleiste
  useEffect(() => {
    setPendingCount(0)
    if (h) api.get<{ items: Pending[] }>(`/api/household/${h.id}/pending`).then(r => setPendingCount(r.items.length)).catch(() => {})
  }, [h?.id, stamp]) // eslint-disable-line react-hooks/exhaustive-deps
  // Sprung aus Mail, Dateien oder DMS: #/household/pending/<Haushalt>
  useEffect(() => {
    const pending = () => {
      const m = /^#\/household\/pending\/(\d+)/.exec(location.hash)
      if (!m) return
      history.replaceState(history.state, '', '#/household')
      setCur(Number(m[1])); setPage('pending')
    }
    // [feature:hhitems]
    // Sprung aus dem DMS: #/household/inventory/<Haushalt>/<Gegenstand> - Abschnitt Inventar, Akte des Gegenstands offen
    const toItem = () => {
      const m = /^#\/household\/inventory\/(\d+)\/(\d+)/.exec(location.hash)
      if (!m) return false
      history.replaceState(history.state, '', '#/household')
      setCur(Number(m[1])); setPage('inventory'); setInvTree(null); setInvOpen(Number(m[2]))
      return true
    }
    // [/feature:hhitems]
    // [feature:dmtable]
    // Sprung aus einer Tabelle: #/household/entry/<Haushalt>/<Buchung> bzw. #/household/recurring/<Haushalt>/<Buchung>
    const toEntry = () => {
      const m = /^#\/household\/(entry|recurring)\/(\d+)\/(\d+)/.exec(location.hash)
      if (!m) return false
      history.replaceState(history.state, '', '#/household')
      setCur(Number(m[2])); setTarget({ hid: Number(m[2]), page: m[1] === 'entry' ? 'entries' : 'recurring', id: Number(m[3]) }); setPage(m[1] === 'entry' ? 'entries' : 'recurring')
      return true
    }
    // [/feature:dmtable]
    const jump = () => {
      if (featureOn('hhitems') && toItem()) return // [feature:hhitems]
      if (toEntry()) return // [feature:dmtable]
      pending()
    }
    jump()
    window.addEventListener('hashchange', jump)
    return () => window.removeEventListener('hashchange', jump)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const reload = () => setStamp(x => x + 1)
  // tree: Ordner eines Inventar-Baums; erst nach der Rückfrage der Akte setzen, sonst überschreibt das Zurücksetzen die Wahl
  const go = async (p: Page, tree: InvTreePick | null = null) => {
    if (!await leaveRecord()) return // [feature:hhitems]
    setPage(p); if (mobile) closePane()
    setInvTree(tree) // [feature:hhitems]
  }
  // Einladung angenommen oder abgelehnt: zurück zu den Buchungen
  const inviteId = page.startsWith('invite:') ? Number(page.slice(7)) : null
  const invite = list?.invites.find(i => i.id === inviteId) ?? null
  useEffect(() => { if (inviteId != null && list && !invite) setPage('entries') }, [list]) // eslint-disable-line react-hooks/exhaustive-deps

  const newHousehold = async () => {
    const name = await askText(t('Neuer Haushalt'), '', t('Name'), t('Anlegen'))
    if (!name) return
    api.post<Household>('/api/household', { name }).then(x => { setCur(x.id); setPage('entries'); reload() }).catch(fail)
  }
  const rename = async () => {
    if (!h) return
    const name = await askText(t('Haushalt umbenennen'), h.name, t('Name'), t('Umbenennen'))
    if (name) api.put(`/api/household/${h.id}`, { name }).then(reload).catch(fail)
  }
  const leave = async () => {
    if (!h || !await askConfirm(t('Haushalt verlassen'), t('„{name}“ verlassen? Du siehst die Buchungen dann nicht mehr; deine Bankkonten werden aus dem Haushalt entfernt.', { name: h.name }), t('Verlassen'))) return
    api.post(`/api/household/${h.id}/leave`).then(() => { setCur(null); reload() }).catch(fail)
  }
  const dissolve = async () => {
    if (!h || !await askConfirm(t('Haushalt auflösen'), (featureOn('filearea') ? t('„{name}“ mit allen Buchungen, wiederkehrenden Buchungen und Einstellungen auflösen? Das lässt sich nicht rückgängig machen. Belege bleiben in „Meine Dateien“.', { name: h.name })
      : t('„{name}“ mit allen Buchungen, wiederkehrenden Buchungen und Einstellungen auflösen? Das lässt sich nicht rückgängig machen.', { name: h.name })) /* [feature:desktop] */, t('Auflösen'))) return
    api.del(`/api/household/${h.id}`).then(() => { setCur(null); reload() }).catch(fail)
  }
  const answer = (accept: boolean) => {
    if (!invite) return
    api.post(`/api/household/${invite.id}/${accept ? 'accept' : 'leave'}`).then(() => {
      if (accept) { setCur(invite.id); notify(t('Du bist jetzt Mitglied von „{name}“.', { name: invite.name }), undefined, 'success') }
      setPage('entries'); reload()
    }).catch(fail)
  }

  const picker = <Menu>
    <MenuTrigger disableButtonEnhancement>
      <RibbonButton key="Haushalt wählen" icon={<HomeMoney20Regular />} label={h ? h.name : t('Haushalt wählen')} title={t('Aktiver Haushalt')} />
    </MenuTrigger>
    <MenuPopover>
      <MenuList checkedValues={{ hh: cur ? [String(cur)] : [] }} onCheckedValueChange={async (_, d) => { if (!await leaveRecord()) return; setCur(Number(d.checkedItems[0])); setPage(p => p.startsWith('invite:') ? 'entries' : p) }}>
        {list?.households.map(x => <MenuItemRadio key={x.id} name="hh" value={String(x.id)}>{x.name}</MenuItemRadio>)}
        {(list?.households.length ?? 0) > 0 && <MenuDivider />}
        <MenuItem icon={<Add20Regular />} onClick={newHousehold}>{t('Neuer Haushalt …')}</MenuItem>
      </MenuList>
    </MenuPopover>
  </Menu>

  const startItems = <>
    <div ref={setSlot} style={{ display: 'contents' }} />
    {/* Noch kein Haushalt: erster Schritt vorn als Hauptknopf wie in den anderen Bereichen */}
    {list && !list.households.length && !invite && <>
      <RibbonButton icon={<Add20Regular />} label={t('Neuer Haushalt')} primary onClick={newHousehold} />
      <RibbonDivider />
    </>}
    {picker}
    <RibbonButton icon={<ArrowSync20Regular />} label={t('Aktualisieren')} onClick={() => { reload(); loadSettings() }} />
    {h && <><div style={{ flex: 1 }} />
      <div className={s.saldo} title={t('Einzahlungen und Einnahmen des Haushalts minus seine Ausgaben, bis heute')}>
        <span className={s.saldoLabel}>{t('Haushaltssaldo')}</span>
        <span className={h.balance > 0 ? s.pos : h.balance < 0 ? s.neg : undefined}>{fmtMoney(h.balance)}</span>
      </div></>}
  </>
  const householdItems = <>
    <RibbonButton icon={<Add20Regular />} label={t('Neuer Haushalt')} primary={!list?.households.length && !invite} onClick={newHousehold} />
    <RibbonButton icon={<Rename20Regular />} label={t('Umbenennen')} disabled={!h} onClick={rename} />
    <RibbonDivider />
    <RibbonButton icon={<PersonAdd20Regular />} label={t('Mitglied einladen')} disabled={!h} onClick={() => setInviting(true)} />
    <RibbonButton icon={<DoorArrowRight20Regular />} label={t('Haushalt verlassen')} disabled={!h || h.isFounder} onClick={leave}
      title={h?.isFounder ? t('Wer den Haushalt gegründet hat, kann ihn nur auflösen.') : undefined} />
    <RibbonButton icon={<Delete20Regular />} label={t('Haushalt auflösen')} disabled={!h?.isFounder} onClick={dissolve} />
  </>
  const viewItems = <>
    {!mobile && <RibbonButton icon={<PanelLeft20Regular />} label={t('Abschnittsleiste')} pressed={paneOpen} onClick={togglePane} />}
    {/* [feature:hhitems] */}
    {page === 'inventory' && featureOn('hhitems') && h && !invRecord && <>
      <RibbonDivider />
      <RibbonButton icon={<TextBulletListLtr20Regular />} label={t('Liste')} pressed={invView === 'list'} onClick={() => showInv('list')} />
      <RibbonButton icon={<Grid20Regular />} label={t('Kacheln')} pressed={invView === 'tiles'} onClick={() => showInv('tiles')} />
    </>}
    {/* [/feature:hhitems] */}
    <RibbonDivider />
    <RibbonDisplayMenu />
  </>

  const sections: [Page, React.ReactNode, string][] = [
    ['pending', <ReceiptSearch20Regular />, t('Inbox')],
    ['entries', <ReceiptMoney20Regular />, t('household|Buchungen')],
    ['recurring', <ArrowRepeatAll20Regular />, t('Wiederkehrende Buchungen')],
    // [feature:hhitems]
    ...(featureOn('hhitems') ? [['inventory', <Box20Regular />, t('Inventar')] as [Page, React.ReactNode, string]] : []),
    // [/feature:hhitems]
    ['report', <DataBarVertical20Regular />, t('Auswertung')],
  ]
  const settingsSections: [Page, React.ReactNode, string][] = [
    ['members', <People20Regular />, t('Mitglieder')],
    ['categories', <Tag20Regular />, t('Kategorien')],
    ['merchants', <BuildingShop20Regular />, t('household|Händler')],
  ]
  const row = ([key, icon, label]: [Page, React.ReactNode, string], count?: number) => {
    // [feature:hhitems]
    const on = page === key && !(key === 'inventory' && invTree)
    // [feature:hhitems:else]
    // const on = page === key
    // [/feature:hhitems]
    return <div key={key} className={mergeClasses(nv.row, on && nv.active)} onClick={() => go(key)} {...pressable(() => go(key))}>
      {icon}<span className={nv.name} title={label}>{label}</span>{count != null && <span className={nv.count}>{count}</span>}
    </div>
  }
  // Ohne Haushalt und Einladung bliebe die Abschnittsleiste leer
  const side = (
    <SidePane open={paneOpen && (!!h || !!list?.invites.length)} onClose={closePane} className={mergeClasses(nv.pane, s.side)} width={{ key: 'household.side', def: 250 }}>
      {h && <>
        <div className={mergeClasses(nv.section, nv.first)}>{h.name}</div>
        {sections.map(x => row(x, x[0] === 'pending' && pendingCount ? pendingCount : undefined))}
        {/* [feature:hhitems] */}
        {featureOn('hhitems') && <InventoryTrees h={h} version={invVersion + stamp} active={page === 'inventory' ? invTree : null}
          onPick={p => go('inventory', p)} onRevise={f => setInvTree(a => a && f(a))}
          onChanged={() => { setInvVersion(x => x + 1); setInvSync(x => x + 1); loadSettings() }} />}
        {/* [/feature:hhitems] */}
        <div className={nv.section}>{t('Einstellungen')}</div>
        {settingsSections.map(x => row(x, x[0] === 'members' ? h.members.length : undefined))}
      </>}
      {(list?.invites.length ?? 0) > 0 && <>
        <div className={mergeClasses(nv.section, !h && nv.first)}>{t('Einladungen')}</div>
        {list!.invites.map(i => row([`invite:${i.id}`, <Mail20Regular />, i.name]))}
      </>}
    </SidePane>
  )

  const names = useMemo(() => {
    const set = new Set<string>(Object.keys(settings?.merchants ?? {}))
    for (const k of Object.keys(settings?.builtinMerchants ?? {})) set.add(k)
    return [...set].sort((a, b) => a.localeCompare(b))
  }, [settings])

  let body: React.ReactNode
  if (list == null) body = <Spinner style={{ margin: 'auto' }} />
  else if (invite) body = <div className={s.page}>
    <PageActions>
      <RibbonButton icon={<Checkmark20Regular />} label={t('Einladung annehmen')} primary onClick={() => answer(true)} />
      <RibbonButton icon={<Dismiss20Regular />} label={t('Einladung ablehnen')} onClick={() => answer(false)} />
    </PageActions>
    <div className={s.invite}>
      <b>{invite.name}</b>
      <div>{invite.by ? t('{name} lädt dich in den Haushalt „{household}“ ein.', { name: invite.by.name, household: invite.name }) : t('Einladung in den Haushalt „{household}“.', { household: invite.name })}</div>
      <div className={s.muted}>{t('Als Mitglied siehst und buchst du alles im Haushalt. Annehmen oder ablehnen über das Menüband.')}</div>
    </div>
  </div>
  else if (!h) body = <EmptyState icon={<HomeMoney20Regular />} title={t('Noch kein Haushalt')}
    text={t('Lege einen Haushalt an und lade weitere Benutzer dieses Servers als Mitglieder ein.')}
    action={{ label: t('Haushalt anlegen'), icon: <Add20Regular />, onClick: newHousehold }}>
    {(list.invites.length ?? 0) > 0 && <span className={s.muted}>{t('Offene Einladungen stehen links.')}</span>}
  </EmptyState>
  else if (!settings) body = <Spinner style={{ margin: 'auto' }} />
  // stamp lädt die Seite neu, ohne sie neu aufzubauen: Zeitraum, Suche und Auswahl bleiben nach dem Speichern stehen
  else body = <>
    {page === 'entries' && <EntriesPage key={h.id} stamp={stamp} h={h} settings={settings} names={names} onChanged={reload}
      target={target?.page === 'entries' && target.hid === h.id ? target.id : null} onTarget={() => setTarget(null)} // [feature:dmtable]
    />}
    {page === 'pending' && <PendingPage key={h.id} stamp={stamp} h={h} settings={settings} names={names} onChanged={reload} onCount={setPendingCount} />}
    {page === 'recurring' && <RecurringPage key={h.id} stamp={stamp} h={h} settings={settings} names={names} onChanged={reload}
      target={target?.page === 'recurring' && target.hid === h.id ? target.id : null} onTarget={() => setTarget(null)} // [feature:dmtable]
    />}
    {/* [feature:hhitems] */}
    {page === 'inventory' && featureOn('hhitems') && <InventoryPage key={h.id} h={h} view={invView} onCategories={() => go('categories')} tree={invTree} onChanged={() => setInvVersion(x => x + 1)} sync={invSync + stamp}
      openItem={invOpen} onOpened={() => setInvOpen(null)} guard={invGuard}
      onRecord={open => { setInvRecord(open); setTab(open ? 'item' : 'start') }} />}
    {/* [/feature:hhitems] */}
    {page === 'report' && <ReportPage key={h.id} stamp={stamp} h={h} settings={settings} />}
    {page === 'members' && <MembersPage h={h} onInvite={() => setInviting(true)} onChanged={reload} onLeave={leave} onDissolve={dissolve} />}
    {page === 'categories' && <CategoriesPage h={h} settings={settings} onChanged={categoriesChanged} />}
    {page === 'merchants' && <MerchantsPage h={h} settings={settings} onChanged={loadSettings} />}
  </>

  return (
    <div className={s.outer}>
      {mobile
        ? <MobileRibbonRow onMenu={togglePane} view={tab === 'view'} onView={() => setTab(tab === 'view' ? 'start' : 'view')}
          area="household" editorTabs={[[t('ribbon|Start'), startItems], [t('household|Haushalt'), householdItems], [t('Ansicht'), viewItems]]} // [feature:ribboncustom]
          >
          {tab === 'view' ? viewItems : invRecord ? startItems : <>{startItems}<RibbonDivider />{householdItems}</>}
        </MobileRibbonRow>
        : <RibbonFrame area="household"
          editorTabs={[[t('ribbon|Start'), startItems], [t('household|Haushalt'), householdItems], [t('Ansicht'), viewItems]]} // [feature:ribboncustom]
          tabs={<RibbonTabs value={tab} onChange={v => setTab(v as any)}
          tabs={invRecord ? [['start', t('ribbon|Start')], ['item', t('Gegenstand')], ['view', t('Ansicht')]] // [feature:hhitems]
            : [['start', t('ribbon|Start')], ['household', t('household|Haushalt')], ['view', t('Ansicht')]]} />}>
          <Ribbon>{tab === 'start' ? startItems : tab === 'household' ? householdItems : tab === 'item' ? <div ref={setItemSlot} style={{ display: 'contents' }} /> : viewItems}</Ribbon>
        </RibbonFrame>}
      <div className={s.root}>
        {side}
        <ActionSlot.Provider value={tab === 'start' || mobile ? slot : null}>
          <ItemSlot.Provider value={itemSlot}>
            <div className={s.main}>{body}</div>
          </ItemSlot.Provider>
        </ActionSlot.Provider>
      </div>
      {inviting && h && <InviteDialog members={h.members} onClose={() => setInviting(false)} onInvite={async user => {
        await api.post(`/api/household/${h.id}/invite`, { user })
        setInviting(false); reload(); notify(t('Einladung verschickt.'), undefined, 'success')
      }} />}
    </div>
  )
}

interface PageProps { stamp: number; h: Household; settings: Settings; names: string[]; onChanged: () => void
  /** Sprung aus einer Tabelle: diese Buchung öffnen */
  target?: number | null; onTarget?: () => void // [feature:dmtable]
}

/** Buchung aus einem gelesenen Bon: Positionen mit Kategorie-Vorschlag, Händler als Empfänger, Haushalt gesamt als Zahler. */
function entryFromScan(scan: ScanAnswer, settings: Settings): Entry {
  const items: Item[] = scan.items.map(i => ({ ...i, amount: i.amount ?? 0, unsure: i.unsure || i.amount == null }))
  const sum = items.reduce((n, i) => n + i.amount, 0)
  // Kategorie der Buchung: Händler, sonst die häufigste der Positionen
  const counts = new Map<string, number>()
  for (const i of items) if (i.category && i.kind === 'item') counts.set(i.category, (counts.get(i.category) ?? 0) + Math.abs(i.amount))
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
  // Gutschrift: das Geld kommt vom Absender zurück
  const party: Party = { type: 'external', name: scan.merchant ?? '' }
  const note = scan.kind === 'invoice' && scan.number ? t('Rechnung {number}', { number: scan.number }) : ''
  return {
    id: 0, date: scan.date ?? today(), amount: scan.total ?? sum, payer: scan.credit ? party : HOME, payee: scan.credit ? HOME : party,
    category: merchantCategory(settings, scan.merchant) ?? top, payment: scan.payment ?? (scan.kind === 'invoice' ? 'transfer' : null), note, items, source: 'receipt',
    receiptUser: scan.receipt.user, receiptPath: scan.receipt.path, receiptFile: scan.receipt.file, receiptHash: scan.receipt.hash,
  }
}

const emptyEntry = (): Entry => ({ id: 0, date: today(), amount: 0, payer: HOME, payee: { type: 'external', name: '' }, category: null, note: '', items: [] })

/** Neue Buchung mit angehängtem Beleg (ohne Texterkennung). */
const entryWithReceipt = (r: ReceiptInfo): Entry =>
  ({ ...emptyEntry(), source: 'receipt', receiptUser: r.user, receiptPath: r.path, receiptFile: r.file, receiptHash: r.hash })

interface EditState { entry: Entry; title: string; uploaded?: string | null; duplicates?: Brief[]; tab?: EntryTab }

/** Vorlage für eine wiederkehrende Buchung aus einer vorhandenen Buchung: monatlich, Start am nächsten Stichtag ab heute (nichts rückwirkend). */
function recurringFrom(e: Entry): Recurring {
  const [y, m, d] = e.date.split('-').map(Number)
  const now = today()
  let n = 1, start = e.date
  do {
    const last = new Date(y, m - 1 + n + 1, 0).getDate()
    start = iso(new Date(y, m - 1 + n, Math.min(d, last)))
    n++
  } while (start < now)
  return { ...newRecurring(), amount: e.amount, payer: e.payer, payee: e.payee, category: e.category ?? null, note: e.note, start }
}


function EntriesPage({ h, settings, names, onChanged, stamp, ...jump }: PageProps) {
  const s = useStyles()
  const { fail, notify, me } = useApp()
  const preview = useFilePreview(fail)
  const [period, setPeriod] = useState<Period>('month')
  const [kind, setKind] = useState('')
  const [search, setSearch] = useState('')
  const [rows, setRows] = useState<Entry[] | null>(null)
  const [sel, setSel] = useState<number | null>(null)
  const [edit, setEdit] = useState<EditState | null>(null)
  const [recur, setRecur] = useState<Recurring | null>(null)
  const [dragging, setDragging] = useState(false)
  const [reading, setReading] = useState(false)
  const [picking, setPicking] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const cats = settings.categories
  const load = () => { const r = periodRange(period); api.get<Entry[]>(`/api/household/${h.id}/entries?` + new URLSearchParams(Object.entries(r).filter(([, v]) => v) as [string, string][])).then(setRows).catch(fail) }
  useEffect(() => { load() }, [period, stamp]) // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => (rows ?? []).filter(e => (!kind || e.kind === kind) && (!search.trim() || [partyName(e.payer, h.members), partyName(e.payee, h.members), e.note,
    categoryName(cats, e.category), ...e.items.map(i => i.name)].join(' ').toLowerCase().includes(search.trim().toLowerCase()))), [rows, kind, search, h.members, cats])
  const current = rows?.find(e => e.id === sel) ?? null

  const openNew = () => setEdit({ title: t('Neue Buchung'), entry: emptyEntry() })
  // [feature:dmtable]
  // Auch außerhalb des gewählten Zeitraums: die Buchung selbst laden
  useEffect(() => {
    if (!jump.target) return
    api.get<Entry>(`/api/household/${h.id}/entries/${jump.target}`).then(e => { setSel(e.id); openEdit(e) }).catch(fail).finally(() => jump.onTarget?.())
  }, [jump.target]) // eslint-disable-line react-hooks/exhaustive-deps
  // [/feature:dmtable]
  const openWithReceipt = () => setEdit({ title: t('Neue Buchung'), entry: { ...emptyEntry(), source: 'receipt' }, tab: 'receipt' })
  const openEdit = (e: Entry) => setEdit({ title: t('Buchung bearbeiten'), entry: e })
  const remove = async () => {
    if (!current) return
    const text = t('Buchung vom {date} über {amount} löschen?', { date: fmtDay(current.date), amount: fmtMoney(current.amount) })
    let receipt = false
    // Eigener, hochgeladener Beleg: mit in den Papierkorb legen? (bleibt, wenn eine andere Buchung ihn nutzt)
    if (current.receiptUser === me.id && inReceipts(current.receiptPath)) {
      const c = await askChoice(t('Buchung löschen'), text + ' ' + (featureOn('filearea') ? t('Der Beleg liegt in Meine Dateien unter {path}.', { path: current.receiptPath! }) : t('Zur Buchung gehört ein hochgeladener Beleg.')) /* [feature:desktop] */,
        { value: 'both', label: t('Mit Beleg löschen') }, { value: 'entry', label: t('Nur Buchung löschen') })
      if (c == null) return
      receipt = c === 'both'
    } else if (!await askConfirm(t('Buchung löschen'), text, t('Löschen'))) return
    api.del(`/api/household/${h.id}/entries/${current.id}` + (receipt ? '?receipt=true' : '')).then(() => { setSel(null); onChanged() }).catch(fail)
  }
  const scanned = (scan: ScanAnswer, uploaded: boolean) => {
    const invoice = scan.kind === 'invoice'
    setEdit({ title: invoice ? t('Rechnung übernehmen') : t('Bon übernehmen'), entry: entryFromScan(scan, settings), uploaded: uploaded ? scan.receipt.path : null,
      duplicates: scan.receipt.duplicates, tab: invoice && !scan.items.length ? 'entry' : undefined })
    scanWarning(scan, notify)
  }
  const upload = async (f: File) => {
    setReading(true)
    const form = new FormData()
    form.append('file', f)
    try { scanned(await api.form<ScanAnswer>(`/api/household/${h.id}/scan`, form), true) } catch (e) { fail(e) } finally { setReading(false) }
  }
  const fromFiles = async (path: string) => {
    setReading(true)
    try { scanned(await api.post<ScanAnswer>(`/api/household/${h.id}/scan-file`, { path }), false) } catch (e) { fail(e) } finally { setReading(false) }
  }
  // Datei auf die Liste gezogen: mit Texterkennung lesen, sonst als Beleg einer neuen Buchung anhängen
  const dropped = async (f: File) => {
    if (!isReceiptName(f.name) && !/^image\//.test(f.type) && f.type !== 'application/pdf') { fail(new Error(t('Bitte ein Bild (JPG, PNG, HEIC) oder ein PDF wählen.'))); return }
    // Ohne Texterkennung lassen sich PDFs mit Textebene und E-Rechnungen trotzdem lesen
    if (settings.ocr || isPdfName(f.name) || f.type === 'application/pdf') { upload(f); return }
    try {
      const r = await uploadReceipt(h.id, f)
      setEdit({ title: t('Neue Buchung'), entry: entryWithReceipt(r), uploaded: r.path, duplicates: r.duplicates, tab: 'entry' })
    } catch (e) { fail(e) }
  }

  const cols: AdminCol<Entry>[] = [
    pickCol<Entry, number>({ id: e => e.id, selected: sel, onChange: setSel }),
    { key: 'date', label: () => t('Datum'), width: 100, sort: e => e.date + String(e.id).padStart(9, '0'), render: e => fmtDay(e.date) },
    { key: 'party', label: () => t('Händler oder Quelle'), width: 200, sort: e => partyName(e.kind === 'income' ? e.payer : e.payee, h.members),
      render: e => e.kind === 'transfer' ? <span className={s.muted}>{kindLabel(e.kind)}</span> : partyName(e.kind === 'income' ? e.payer : e.payee, h.members) },
    { key: 'category', label: () => t('Kategorie'), width: 170, sort: e => categoryName(cats, e.category), render: e => categoryName(cats, e.category) },
    { key: 'payer', label: () => t('Zahler'), width: 150, sort: e => partyName(e.payer, h.members), render: e => partyName(e.payer, h.members) },
    { key: 'payee', label: () => t('Empfänger'), width: 150, sort: e => partyName(e.payee, h.members), render: e => partyName(e.payee, h.members) },
    { key: 'amount', label: () => t('Betrag'), width: 110, sort: e => e.amount, render: e => <div className={s.num}>{fmtMoney(e.amount)}</div> },
    { key: 'effect', label: () => t('Haushaltssaldo'), width: 150, sort: e => effect(e), render: e => {
      const x = effect(e)
      return <div className={mergeClasses(s.num, x > 0 ? s.pos : x < 0 ? s.neg : s.muted)}>{x === 0 ? '–' : (x > 0 ? '+' : '') + fmtMoney(x)}</div>
    } },
    { key: 'items', label: () => t('Positionen'), width: 90, sort: e => e.items.length, render: e => e.items.length ? <div className={s.num}>{e.items.length}</div> : '' },
    { key: 'payment', label: () => t('Zahlart'), width: 135, sort: e => paymentLabel(e.payment), render: e => paymentLabel(e.payment) },
    { key: 'source', label: () => t('Herkunft'), width: 150, sort: e => sourceLabel(e.source), render: e => sourceLabel(e.source) },
    { key: 'note', label: () => t('Notiz'), width: 0, sort: e => e.note, render: e => e.note },
  ]
  const total = shown.reduce((n, e) => n + effect(e), 0)
  const costs = shown.filter(e => e.kind === 'expense').reduce((n, e) => n + e.amount, 0)

  return <>
    <PageActions>
      <RibbonButton icon={<Add20Regular />} label={t('Neue Buchung')} primary onClick={openNew} />
      <Menu>
        <MenuTrigger disableButtonEnhancement>
          <RibbonButton icon={<ReceiptAdd20Regular />} label={t('Bon übernehmen')} />
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            <MenuItem icon={<DocumentArrowUp20Regular />} onClick={() => file.current?.click()}>{settings.ocr ? t('Bild oder PDF hochladen …') : t('PDF hochladen …')}</MenuItem>
            {featureOn('filearea') && <MenuItem icon={<FolderOpen20Regular />} onClick={() => setPicking(true)}>{t('Aus Meine Dateien wählen …')}</MenuItem>}
            <MenuDivider />
            <MenuItem icon={<Attach20Regular />} onClick={openWithReceipt}>{t('Buchung mit Beleg, ohne Texterkennung …')}</MenuItem>
            {!settings.ocr && (
              showMissing() && <MenuItem disabled>{settings.ocrReason ?? (
                t('Keine Texterkennung auf diesem Server.'))}</MenuItem>)}
            {/* Desktop: ohne Texterkennung kein Hinweis darauf (eingerichtet wird sie unter DMS → Texterkennung) */}
            {!settings.ocr && <MenuItem disabled>{t('Lesbar sind PDFs mit Text und E-Rechnungen.')}</MenuItem>}
          </MenuList>
        </MenuPopover>
      </Menu>
      <RibbonDivider />
      <RibbonButton icon={<Edit20Regular />} label={t('Bearbeiten')} disabled={!current} onClick={() => current && openEdit(current)} />
      <RibbonButton icon={<Delete20Regular />} label={t('Löschen')} disabled={!current} onClick={remove} />
      <RibbonButton icon={<Open20Regular />} label={t('Beleg öffnen')} disabled={!current?.receiptPath} onClick={() => current && preview.open({ url: entryReceiptUrl(h.id, current.id), name: receiptName(current.receiptPath) })} />
      <RibbonButton icon={<ArrowRepeatAll20Regular />} label={t('Wiederkehrend buchen …')} title={t('Legt aus der gewählten Buchung eine wiederkehrende Buchung an. Sie bucht ab dem nächsten Stichtag automatisch.')}
        disabled={!current} onClick={() => current && setRecur(recurringFrom(current))} />
      {/* [feature:dmtable] */}
      {tableSourcesOn() && <RibbonButton icon={<Table20Regular />} label={t('Als Tabelle öffnen')} disabled={!shown.length} title={t('Buchungen der Liste in eine neue Tabelle übernehmen')}
        onClick={() => openAsTable({ name: t('household|Buchungen') + (period === 'all' ? '' : ' ' + periodLabel(period)), build: async () => (await import('../office/sources/areas')).householdTable(shown, h, cats) })} />}
      {/* [/feature:dmtable] */}
    </PageActions>
    {preview.element}
    <input ref={file} type="file" accept={settings.ocr ? RECEIPT_ACCEPT : 'application/pdf'} hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(f) }} />
    <div className={mergeClasses(s.page, dragging && s.dropping)}
      onDragOver={ev => { if (!edit && ev.dataTransfer.types.includes('Files')) { ev.preventDefault(); setDragging(true) } }}
      onDragLeave={ev => { if (ev.currentTarget === ev.target) setDragging(false) }}
      onDrop={ev => { ev.preventDefault(); setDragging(false); const f = ev.dataTransfer.files?.[0]; if (f) dropped(f) }}>
      <ListHead title={t('household|Buchungen')} count={rows ? shown.length : null} search={{ value: search, onChange: setSearch, placeholder: t('Händler, Notiz, Position') }} />
      <div className={`${s.filters} dm-card dm-card-box dm-filterbar`}>
        <Field label={t('Zeitraum')} size="small">
          <Select size="small" value={period} onChange={(_, d) => setPeriod(d.value as Period)}>
            {(['month', 'lastMonth', 'year', 'lastYear', 'all'] as Period[]).map(p => <option key={p} value={p}>{periodLabel(p)}</option>)}
          </Select>
        </Field>
        <Field label={t('Art')} size="small">
          <Select size="small" value={kind} onChange={(_, d) => setKind(d.value)}>
            <option value="">{t('Alle')}</option>
            <option value="expense">{t('Ausgaben')}</option>
            <option value="income">{t('Einnahmen')}</option>
            <option value="transfer">{t('Zwischen Mitgliedern und Haushalt')}</option>
          </Select>
        </Field>
      </div>
      {rows == null ? <Spinner />
        : <AdminTable empty={rows.length ? t('Keine passenden Buchungen.') : t('Keine Buchungen in diesem Zeitraum. Neue Buchung oder Bon übernehmen im Menüband.')} id="household.entries" cols={cols} rows={shown} rowKey={e => e.id} initialSort={{ col: 'date', desc: true }}
            onRowOpen={e => { setSel(e.id); openEdit(e) }} // [feature:rowdblopen]
            onRowClick={e => setSel(e.id)} active={sel} />}
    </div>
    <div className={s.status}>
      <span>{shown.length === 1 ? t('1 Buchung') : t('{n} Buchungen', { n: shown.length })}</span>
      <span>{t('Ausgaben')}: {fmtMoney(costs)}</span>
      <span>{t('Wirkung auf den Haushaltssaldo')}: <span className={total > 0 ? s.pos : total < 0 ? s.neg : undefined}>{fmtMoney(total)}</span></span>
    </div>
    {reading && <Dialog open modalType="alert">
      <DialogSurface style={{ maxWidth: 380 }}><DialogBody><DialogTitle>{t('Bon wird gelesen …')}</DialogTitle>
        <DialogContent><Spinner size="small" label={t('Texterkennung läuft, das dauert einige Sekunden.')} /></DialogContent></DialogBody></DialogSurface>
    </Dialog>}
    {picking && <AblagePicker title={t('Bon aus Meine Dateien wählen')} multiple={false} rememberKey="household.receipt" start={cameraFolders()}
      accept={i => settings.ocr ? isReceiptName(i.name) : isPdfName(i.name)} onClose={() => setPicking(false)}
      uploadAccept={settings.ocr ? RECEIPT_ACCEPT : 'application/pdf'} onUpload={files => { setPicking(false); if (files[0]) upload(files[0]) }}
      onPick={items => { setPicking(false); if (items[0]) fromFiles(items[0].path) }} />}
    {edit && <EntryDialog hid={h.id} title={edit.title} initial={edit.entry} members={h.members} settings={settings} names={names}
      uploaded={edit.uploaded} duplicates={edit.duplicates} startTab={edit.tab}
      onClose={() => setEdit(null)}
      onSave={async e => {
        const saved = e.id ? await api.put<Entry>(`/api/household/${h.id}/entries/${e.id}`, e) : await api.post<Entry>(`/api/household/${h.id}/entries`, e)
        setEdit(null); setSel(saved.id); onChanged()
      }} />}
    {recur && <RecurringDialog hid={h.id} initial={recur} members={h.members} settings={settings} names={names} onClose={() => setRecur(null)} onSave={async r => {
      await api.post<Recurring>(`/api/household/${h.id}/recurring`, r)
      setRecur(null); onChanged()
      notify(t('Wiederkehrende Buchung angelegt. Sie steht unter „Wiederkehrende Buchungen“.'), undefined, 'success')
    }} />}
  </>
}


/** Hinweise nach dem Lesen eines Belegs (Bon übernehmen und Inbox). */
function scanWarning(scan: ScanAnswer, notify: (title: string, body?: string, intent?: 'success' | 'error' | 'info' | 'warning') => void) {
  if (scan.kind === 'invoice') {
    if (scan.total == null) notify(t('Der Rechnungsbetrag ließ sich nicht lesen. Bitte Betrag eintragen.'), undefined, 'warning')
  }
  else if (scan.pagesTotal && scan.pages && scan.pagesTotal > scan.pages)
    notify(t('Das PDF hat {total} Seiten; gelesen wurden die ersten {n}. Bitte Betrag und Positionen prüfen.', { total: scan.pagesTotal, n: scan.pages }), undefined, 'warning')
  else if (!scan.items.length) notify(t('Auf dem Bon wurden keine Positionen erkannt. Betrag, Empfänger und Kategorie reichen für die Buchung.'), undefined, 'warning')
}

interface AddedAnswer { added: number; known: number; skipped: number }

/**
 * Inbox (E1-E7): aus Mail, Dateien, DMS, Mailregeln und mehreren hochgeladenen Dateien. Gelesen wird im Hintergrund;
 * „Prüfen und buchen“ öffnet den Buchungsdialog wie „Bon übernehmen“, nach dem Speichern verschwindet der Beleg aus der Liste.
 */
function PendingPage({ h, settings, names, onChanged, onCount, stamp }: PageProps & { onCount: (n: number) => void }) {
  const s = useStyles()
  const { fail, notify } = useApp()
  const preview = useFilePreview(fail)
  const [rows, setRows] = useState<Pending[] | null>(null)
  const [sel, setSel] = useState<number | null>(null)
  const [edit, setEdit] = useState<(EditState & { pending: number }) | null>(null)
  const [picking, setPicking] = useState(false)
  const [dragging, setDragging] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const load = () => api.get<{ items: Pending[] }>(`/api/household/${h.id}/pending`).then(r => { setRows(r.items); onCount(r.items.length) }).catch(fail)
  useEffect(() => { load() }, [stamp]) // eslint-disable-line react-hooks/exhaustive-deps
  // Solange gelesen wird: alle drei Sekunden nachsehen
  const busy = rows?.some(p => p.state === 'queued' || p.state === 'reading') ?? false
  useEffect(() => {
    if (!busy) return
    const timer = setInterval(load, 3000)
    return () => clearInterval(timer)
  }, [busy]) // eslint-disable-line react-hooks/exhaustive-deps
  const current = rows?.find(p => p.id === sel) ?? null

  const added = (r: AddedAnswer) => {
    const parts = [r.added === 1 ? t('1 Beleg') : t('{n} Belege', { n: r.added })]
    if (r.known) parts.push(t('{n} schon in der Liste', { n: r.known }))
    if (r.skipped) parts.push(t('{n} übersprungen', { n: r.skipped }))
    notify(parts.join(', '), undefined, r.added ? 'success' : 'warning')
    load()
  }
  const upload = async (files: File[]) => {
    const fit = files.filter(f => isReceiptName(f.name) || /^image\//.test(f.type) || f.type === 'application/pdf')
    if (!fit.length) { fail(new Error(t('Bitte ein Bild (JPG, PNG, HEIC) oder ein PDF wählen.'))); return }
    try {
      const sum: AddedAnswer = { added: 0, known: 0, skipped: files.length - fit.length }
      for (let i = 0; i < fit.length; i += 10) {
        const form = new FormData()
        for (const f of fit.slice(i, i + 10)) form.append('file', f)
        const r = await api.form<AddedAnswer>(`/api/household/${h.id}/pending/upload`, form)
        sum.added += r.added; sum.known += r.known; sum.skipped += r.skipped
      }
      added(sum)
    } catch (e) { fail(e) }
  }
  const fromFiles = (paths: string[]) => api.post<AddedAnswer>(`/api/household/${h.id}/pending`, { paths }).then(added).catch(fail)
  const check = async (p: Pending) => {
    if (p.state !== 'ready') return
    try {
      const scan = await api.get<ScanAnswer>(`/api/household/${h.id}/pending/${p.id}`)
      const invoice = scan.kind === 'invoice'
      setEdit({ pending: p.id, title: invoice ? t('Rechnung übernehmen') : t('Bon übernehmen'), entry: entryFromScan(scan, settings), uploaded: null,
        duplicates: scan.receipt.duplicates, tab: invoice && !scan.items.length ? 'entry' : undefined })
      scanWarning(scan, notify)
    } catch (e) { fail(e) }
  }
  const retry = (p: Pending) => api.post(`/api/household/${h.id}/pending/${p.id}/retry`).then(load).catch(fail)
  const remove = async (p: Pending) => {
    let withFile = false
    if (inReceipts(p.path)) {
      const c = await askChoice(t('Aus der Liste nehmen'), (featureOn('filearea') ? t('„{name}“ aus der Liste nehmen? Der Beleg liegt in Meine Dateien unter {path}.', { name: p.name, path: p.path })
        : t('„{name}“ aus der Liste nehmen?', { name: p.name })) /* [feature:desktop] */,
        { value: 'both', label: t('Mit Beleg löschen') }, { value: 'list', label: t('Nur aus der Liste') })
      if (c == null) return
      withFile = c === 'both'
    } else if (!await askConfirm(t('Aus der Liste nehmen'), t('„{name}“ aus der Liste nehmen? Die Datei bleibt, wo sie ist.', { name: p.name }), t('Entfernen'))) return
    api.del(`/api/household/${h.id}/pending/${p.id}` + (withFile ? '?file=true' : '')).then(() => { setSel(null); load() }).catch(fail)
  }

  const cols: AdminCol<Pending>[] = [
    pickCol<Pending, number>({ id: p => p.id, selected: sel, onChange: setSel }),
    { key: 'state', label: () => t('Stand'), width: 120, sort: p => p.state, render: p => p.state === 'error'
      ? <span className={s.neg}>{pendingStateLabel(p.state)}</span>
      : p.state === 'ready' ? pendingStateLabel(p.state) : <span className={s.muted}>{pendingStateLabel(p.state)}</span> },
    { key: 'name', label: () => t('Datei'), width: 220, sort: p => p.name, render: p => p.name },
    { key: 'origin', label: () => t('Herkunft'), width: 110, sort: p => pendingOriginLabel(p.origin), render: p => pendingOriginLabel(p.origin) },
    { key: 'merchant', label: () => t('Händler oder Quelle'), width: 180, sort: p => p.merchant ?? '', render: p => p.merchant ?? '' },
    { key: 'date', label: () => t('Datum'), width: 100, sort: p => p.date ?? '', render: p => fmtDay(p.date) },
    { key: 'total', label: () => t('Betrag'), width: 110, sort: p => p.total ?? 0, render: p => p.total == null ? '' : <div className={s.num}>{fmtMoney(p.total)}</div> },
    { key: 'items', label: () => t('Positionen'), width: 90, sort: p => p.items, render: p => p.items ? <div className={s.num}>{p.items}</div> : '' },
    { key: 'error', label: () => t('Hinweis'), width: 0, sort: p => p.error ?? '', render: p => p.error ? <span className={s.muted}>{tError(p.error)}</span> : '' },
  ]
  const openReceipt = (p: Pending) => preview.open({ url: '/api/files/download?' + q({ path: p.path, inline: true }), download: '/api/files/download?' + q({ path: p.path }), name: receiptName(p.path) || p.name })
  return <>
    <PageActions>
      <RibbonButton icon={<Checkmark20Regular />} label={t('Prüfen und buchen')} disabled={current?.state !== 'ready'} onClick={() => current && check(current)} />
      <RibbonButton icon={<Open20Regular />} label={t('Beleg öffnen')} disabled={!current} onClick={() => current && openReceipt(current)} />
      <RibbonButton icon={<ArrowClockwise20Regular />} label={t('Erneut lesen')} disabled={!current || current.state === 'queued' || current.state === 'reading'} onClick={() => current && retry(current)} />
      <RibbonButton icon={<Delete20Regular />} label={t('Aus der Liste nehmen')} disabled={!current} onClick={() => current && remove(current)} />
      <RibbonDivider />
      <RibbonButton icon={<DocumentArrowUp20Regular />} label={t('Hochladen …')} primary onClick={() => file.current?.click()} />
      {featureOn('filearea') && <RibbonButton icon={<FolderOpen20Regular />} label={t('Aus Meine Dateien …')} onClick={() => setPicking(true)} />}
    </PageActions>
    {preview.element}
    <input ref={file} type="file" multiple accept={RECEIPT_ACCEPT} hidden onChange={e => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) upload(f) }} />
    <div className={mergeClasses(s.page, dragging && s.dropping)}
      onDragOver={ev => { if (!edit && ev.dataTransfer.types.includes('Files')) { ev.preventDefault(); setDragging(true) } }}
      onDragLeave={ev => { if (ev.currentTarget === ev.target) setDragging(false) }}
      onDrop={ev => { ev.preventDefault(); setDragging(false); const f = [...(ev.dataTransfer.files ?? [])]; if (f.length) upload(f) }}>
      <ListHead title={t('Inbox')} count={rows?.length} />
      {rows == null ? <Spinner />
        : <AdminTable empty={t('Die Inbox ist leer. Belege kommen aus Mail, Dateien und DMS („In den Haushalt“), über Mailregeln oder über „Hochladen“ im Menüband, auch mehrere auf einmal.')} id="household.pending" cols={cols} rows={rows} rowKey={p => p.id} initialSort={{ col: 'date', desc: true }}
            onRowOpen={p => { setSel(p.id); openReceipt(p) }} // [feature:rowdblopen]
            onRowClick={p => setSel(p.id)} active={sel} />}
    </div>
    <div className={s.status}>
      <span>{rows?.length === 1 ? t('1 Beleg') : t('{n} Belege', { n: rows?.length ?? 0 })}</span>
      {busy && <span>{t('Wird gelesen …')}</span>}
      {!settings.ocr && <span>{t('Ohne Texterkennung lesbar: PDFs mit Text, E-Rechnungen und Mailtexte.')}</span>}
    </div>
    {picking && <AblagePicker title={t('Belege aus Meine Dateien wählen')} rememberKey="household.receipt" start={cameraFolders()}
      accept={i => isReceiptName(i.name)} onClose={() => setPicking(false)}
      uploadAccept={RECEIPT_ACCEPT} onUpload={files => { setPicking(false); upload([...files]) }}
      onPick={items => { setPicking(false); if (items.length) fromFiles(items.map(i => i.path)) }} />}
    {edit && <EntryDialog hid={h.id} title={edit.title} initial={edit.entry} members={h.members} settings={settings} names={names}
      uploaded={null} duplicates={edit.duplicates} startTab={edit.tab}
      onClose={() => setEdit(null)}
      onSave={async e => {
        await api.post<Entry>(`/api/household/${h.id}/entries`, e)
        await api.del(`/api/household/${h.id}/pending/${edit.pending}`)
        setEdit(null); setSel(null); onChanged()
      }} />}
  </>
}

function RecurringPage({ h, settings, names, onChanged, stamp, ...jump }: PageProps) {
  const s = useStyles()
  const { fail } = useApp()
  const [rows, setRows] = useState<Recurring[] | null>(null)
  const [sel, setSel] = useState<number | null>(null)
  const [edit, setEdit] = useState<Recurring | null>(null)
  const load = () => api.get<Recurring[]>(`/api/household/${h.id}/recurring`).then(setRows).catch(fail)
  useEffect(() => { load() }, [stamp]) // eslint-disable-line react-hooks/exhaustive-deps
  const current = rows?.find(r => r.id === sel) ?? null
  // [feature:dmtable]
  useEffect(() => {
    const r = jump.target && rows?.find(x => x.id === jump.target)
    if (r) { setSel(r.id); setEdit(r); jump.onTarget?.() }
  }, [jump.target, rows]) // eslint-disable-line react-hooks/exhaustive-deps
  // [/feature:dmtable]
  const cats = settings.categories
  const cols: AdminCol<Recurring>[] = [
    pickCol<Recurring, number>({ id: r => r.id, selected: sel, onChange: setSel }),
    { key: 'note', label: () => t('Bezeichnung'), width: 200, sort: r => r.note, render: r => r.note || partyName(r.kind === 'income' ? r.payer : r.payee, h.members) },
    // An den Haushalt grün, vom Haushalt an andere rot, sonst ungefärbt (wie die Spalte Haushaltssaldo im Buchungsjournal)
    { key: 'amount', label: () => t('Betrag'), width: 110, sort: r => r.amount, render: r => {
      const x = effect(r)
      return <div className={mergeClasses(s.num, x > 0 ? s.pos : x < 0 ? s.neg : undefined)}>{fmtMoney(r.amount)}</div>
    } },
    { key: 'interval', label: () => t('Intervall'), width: 130, sort: r => intervalText(r), render: r => intervalText(r) },
    { key: 'payer', label: () => t('Zahler'), width: 150, sort: r => partyName(r.payer, h.members), render: r => partyName(r.payer, h.members) },
    { key: 'payee', label: () => t('Empfänger'), width: 150, sort: r => partyName(r.payee, h.members), render: r => partyName(r.payee, h.members) },
    { key: 'category', label: () => t('Kategorie'), width: 160, sort: r => categoryName(cats, r.category), render: r => categoryName(cats, r.category) },
    { key: 'start', label: () => t('Start'), width: 100, sort: r => r.start, render: r => fmtDay(r.start) },
    { key: 'end', label: () => t('Ende'), width: 100, sort: r => r.end ?? '', render: r => fmtDay(r.end) },
    { key: 'next', label: () => t('Nächste Buchung'), width: 130, sort: r => r.next ?? '9', render: r => r.next ? fmtDay(r.next) : <span className={s.muted}>{t('beendet')}</span> },
    { key: 'bank', label: () => t('Lastschrift'), width: 230, sort: r => r.bankKey ? (r.lastDate ?? '0') : '', render: r => {
      if (!r.bankKey) return ''
      // Wartet auf die Lastschrift; mehr als 10 Tage über dem Stichtag: fehlt
      const late = r.next && r.next < iso(new Date(Date.now() - 10 * 86400000))
      const diff = r.lastAmount != null && r.lastAmount !== r.amount ? r.lastAmount - r.amount : 0
      return <span className={late || diff ? s.neg : s.muted}>
        {late ? t('fehlt seit {date}', { date: fmtDay(r.next) }) : r.lastDate ? t('zuletzt {date}', { date: fmtDay(r.lastDate) }) : t('wartet auf Lastschrift')}
        {diff ? ' · ' + t('weicht um {amount} ab', { amount: fmtMoney(diff) }) : ''}
      </span>
    } },
  ]
  return <div className={s.page}>
    <PageActions>
      <RibbonButton icon={<Add20Regular />} label={t('Neue wiederkeh\u00ADrende Buchung')} title={t('Neue wiederkehrende Buchung')} primary onClick={() => setEdit(newRecurring())} />
      <RibbonButton icon={<Edit20Regular />} label={t('Bearbeiten')} disabled={!current} onClick={() => current && setEdit(current)} />
      <RibbonButton icon={<Delete20Regular />} label={t('Löschen')} disabled={!current} onClick={async () => {
        if (!current || !await askConfirm(t('Wiederkehrende Buchung löschen'), t('Löschen? Schon gebuchte Buchungen bleiben.'), t('Löschen'))) return
        api.del(`/api/household/${h.id}/recurring/${current.id}`).then(() => { setSel(null); load() }).catch(fail)
      }} />
      {/* [feature:dmtable] */}
      {tableSourcesOn() && <RibbonButton icon={<Table20Regular />} label={t('Als Tabelle öffnen')} disabled={!rows?.length} title={t('Wiederkehrende Buchungen mit den Kosten im Monat und im Jahr in eine neue Tabelle übernehmen')}
        onClick={() => rows && openAsTable({ name: t('Wiederkehrende Buchungen'), build: async () => (await import('../office/sources/areas')).recurringTable(rows, h, cats) })} />}
      {/* [/feature:dmtable] */}
    </PageActions>
    <ListHead title={t('Wiederkehrende Buchungen')} count={rows?.length} />
    {rows == null ? <Spinner />
      : <AdminTable empty={t('Keine wiederkehrenden Buchungen. Miete, Strom oder eine monatliche Einzahlung lassen sich so automatisch buchen.')} id="household.recurring" cols={cols} rows={rows} rowKey={r => r.id} onRowClick={r => setSel(r.id)} active={sel}
          onRowOpen={r => { setSel(r.id); setEdit(r) }} // [feature:rowdblopen]
        />}
    {edit && <RecurringDialog hid={h.id} initial={edit} members={h.members} settings={settings} names={names} onClose={() => setEdit(null)}
      // [feature:hhseries]
      onSave={async (r, scope) => {
      // [feature:hhseries:else]
      // onSave={async r => {
      // [/feature:hhseries]
      // [feature:hhseries]
      const qs = scope && scope.apply !== 'future' ? '?' + new URLSearchParams({ apply: scope.apply, ...(scope.from ? { from: scope.from } : {}) }) : ''
      const saved = r.id ? await api.put<Recurring>(`/api/household/${h.id}/recurring/${r.id}${qs}`, r) : await api.post<Recurring>(`/api/household/${h.id}/recurring`, r)
      // [feature:hhseries:else]
      // const saved = r.id ? await api.put<Recurring>(`/api/household/${h.id}/recurring/${r.id}`, r) : await api.post<Recurring>(`/api/household/${h.id}/recurring`, r)
      // [/feature:hhseries]
      setEdit(null); setSel(saved.id); onChanged()
    }} />}
  </div>
}

function Bars({ title, rows, label }: { title: string; rows: { key: string | null; amount: number }[]; label: (k: string | null) => string }) {
  const s = useStyles()
  const max = Math.max(1, ...rows.map(r => Math.abs(r.amount)))
  return <div className={s.chart}>
    <div className={s.chartTitle}>{title}</div>
    {rows.length === 0 && <div className={s.muted}>{t('Keine Ausgaben in diesem Zeitraum.')}</div>}
    {rows.map(r => <div key={r.key ?? ''} className={s.bar} title={`${label(r.key)}: ${fmtMoney(r.amount)}`}>
      <span className={s.barName}>{label(r.key)}</span>
      <div className={s.barTrack}><div className={s.barFill} style={{ width: `${Math.max(0, r.amount) / max * 100}%` }} /></div>
      <span className={s.num}>{fmtMoney(r.amount)}</span>
    </div>)}
  </div>
}

// [feature:dmtable]
/** „Auswertung 2026“ oder „Auswertung Dezember 2026“: gilt auch noch, wenn die Tabelle später geöffnet wird */
const reportName = (p: Period) => {
  const { from } = periodRange(p)
  return [t('Auswertung'), !from ? '' : p === 'year' || p === 'lastYear' ? from.slice(0, 4) : new Date(from + 'T12:00:00').toLocaleDateString(locale, { month: 'long', year: 'numeric' })].filter(Boolean).join(' ')
}
// [/feature:dmtable]
function ReportPage({ h, settings, stamp }: { h: Household; settings: Settings; stamp: number }) {
  const s = useStyles()
  const { fail } = useApp()
  const [period, setPeriod] = useState<Period>('year')
  const [scope, setScope] = useState<'household' | 'all'>('household')
  const [r, setR] = useState<Report | null>(null)
  useEffect(() => {
    setR(null)
    const range = periodRange(period)
    api.get<Report>(`/api/household/${h.id}/report?` + new URLSearchParams({ ...range, ...(scope === 'all' ? { scope: 'all' } : {}) } as Record<string, string>)).then(setR).catch(fail)
  }, [period, scope, stamp]) // eslint-disable-line react-hooks/exhaustive-deps
  const cats = settings.categories
  const maxMonth = Math.max(1, ...(r?.months ?? []).map(m => m.costs))
  const tile = (label: string, value: number, title?: string, signed?: boolean) => <div className={s.tile} title={title}>
    <div className={s.tileLabel}>{label}</div>
    <div className={mergeClasses(s.tileValue, signed && (value > 0 ? s.pos : value < 0 ? s.neg : undefined))}>{fmtMoney(value)}</div>
  </div>
  return <div className={s.page}>
    {/* [feature:dmtable] */}
    {tableSourcesOn() && <PageActions>
      <RibbonButton icon={<Table20Regular />} label={t('Als Tabelle öffnen')} disabled={!r?.months.length} title={t('Summen je Kategorie und Monat in eine neue Tabelle übernehmen')}
        onClick={() => r && openAsTable({ name: reportName(period), summary: true, build: async () => (await import('../office/sources/areas')).reportTable(h, cats, scope === 'all', r) })} />
    </PageActions>}
    {/* [/feature:dmtable] */}
    <ListHead title={t('Auswertung')} />
    <div className={`${s.filters} dm-card dm-card-box dm-filterbar`}>
      <Field label={t('Zeitraum')} size="small">
        <Select size="small" value={period} onChange={(_, d) => setPeriod(d.value as Period)}>
          {(['month', 'lastMonth', 'year', 'lastYear', 'all'] as Period[]).map(p => <option key={p} value={p}>{periodLabel(p)}</option>)}
        </Select>
      </Field>
      <Field label={t('Ausgaben')} size="small">
        <Select size="small" value={scope} onChange={(_, d) => setScope(d.value as 'household' | 'all')}>
          <option value="household">{t('Nur vom Haushalt bezahlt')}</option>
          <option value="all">{t('Alle erfassten Ausgaben')}</option>
        </Select>
      </Field>
    </div>
    {r == null ? <Spinner /> : <>
      <div className={s.tiles}>
        {tile(t('Haushaltssaldo'), r.balance, t('Stand am Ende des Zeitraums'), true)}
        {tile(scope === 'all' ? t('Alle erfassten Ausgaben') : t('Vom Haushalt bezahlt'), r.costs, r.count === 1 ? t('1 Buchung') : t('{n} Buchungen', { n: r.count }))}
        {tile(t('Von Mitgliedern selbst bezahlt'), r.paidByMembers, t('Erfasst, berührt den Haushaltssaldo nicht'))}
        {tile(t('Einzahlungen der Mitglieder'), r.deposits)}
        {tile(t('Einnahmen des Haushalts'), r.income)}
        {tile(t('Pfand-Saldo'), r.pfand.saldo, t('Pfand bezahlt {a}, zurück {b}', { a: fmtMoney(r.pfand.paid), b: fmtMoney(r.pfand.back) }))}
      </div>
      <div className={s.charts}>
        <Bars title={t('Kosten nach Kategorie')} rows={r.byCategory} label={k => categoryName(cats, k)} />
        <Bars title={t('Kosten nach Händler')} rows={r.byMerchant.slice(0, 12)} label={k => k ?? t('Unbekannt')} />
        {!!r.byIncome?.length && <Bars title={t('Einnahmen nach Kategorie')} rows={r.byIncome} label={k => categoryName(cats, k)} />}
      </div>
      <div className={s.chart}>
        <div className={s.chartTitle}>{t('Kosten nach Monat')}</div>
        {r.months.length === 0 ? <div className={s.muted}>{t('Keine Buchungen in diesem Zeitraum.')}</div> : <>
          <div className={s.cols}>
            {r.months.map(m => <div key={m.key} className={s.col} title={`${m.key}: ${fmtMoney(m.costs)}`}>
              <div className={s.colFill} style={{ height: `${m.costs / maxMonth * 100}%` }} />
            </div>)}
          </div>
          <div className={s.colLabels}>{r.months.map(m => <span key={m.key}>{m.key.slice(5)}/{m.key.slice(2, 4)}</span>)}</div>
        </>}
      </div>
      <div className={s.muted}>{t('Einzelsalden der Mitglieder gibt es hier nicht; Buchungen zwischen Mitgliedern ändern den Haushaltssaldo nicht.')}</div>
    </>}
  </div>
}

function MembersPage({ h, onInvite, onChanged, onLeave, onDissolve }: { h: Household; onInvite: () => void; onChanged: () => void; onLeave: () => void; onDissolve: () => void }) {
  const s = useStyles()
  const { fail } = useApp()
  const [sel, setSel] = useState<string | null>(null)
  const current = h.members.find(m => m.id === sel)
  const cols: AdminCol<Member>[] = [
    pickCol<Member, string>({ id: m => m.id, selected: sel, onChange: setSel }),
    { key: 'name', label: () => t('Name'), width: 0, sort: m => m.name, render: m => m.name },
    { key: 'state', label: () => t('Status'), width: 160, sort: m => m.state, render: m => m.state === 'invited' ? t('Eingeladen') : t('Mitglied') },
    { key: 'founder', label: () => t('Rolle'), width: 160, sort: m => m.founder ? 0 : 1, render: m => m.founder ? t('Gegründet') : '' },
  ]
  return <div className={s.page}>
    <PageActions>
      <RibbonButton icon={<PersonAdd20Regular />} label={t('Mitglied einladen')} primary onClick={onInvite} />
      <RibbonButton icon={<PersonDelete20Regular />} label={current?.state === 'invited' ? t('Einladung zurückziehen') : t('Mitglied entfernen')}
        disabled={!h.isFounder || !current || current.founder} title={h.isFounder ? undefined : t('Nur wer den Haushalt gegründet hat, kann Mitglieder entfernen.')}
        onClick={async () => {
          if (!current || !await askConfirm(t('Mitglied entfernen'), t('{name} aus „{household}“ entfernen? Seine Bankkonten werden aus dem Haushalt entfernt; Buchungen bleiben.', { name: current.name, household: h.name }), t('Entfernen'))) return
          api.del(`/api/household/${h.id}/members/${encodeURIComponent(current.id)}`).then(() => { setSel(null); onChanged() }).catch(fail)
        }} />
      <RibbonDivider />
      {h.isFounder
        ? <RibbonButton icon={<Delete20Regular />} label={t('Haushalt auflösen')} onClick={onDissolve} />
        : <RibbonButton icon={<DoorArrowRight20Regular />} label={t('Haushalt verlassen')} onClick={onLeave} />}
    </PageActions>
    <ListHead title={t('Mitglieder')} count={h.members.length} />
    <AdminTable id="household.members" empty={t('Keine Einträge.')} cols={cols} rows={h.members} rowKey={m => m.id} onRowClick={m => setSel(m.id)} active={sel} />
    <div className={s.muted}>{t('Alle Mitglieder sehen und buchen alles im Haushalt. Eingeladene sehen den Haushalt erst, wenn sie die Einladung annehmen.')}</div>
  </div>
}

function CategoriesPage({ h, settings, onChanged }: { h: Household; settings: Settings; onChanged: () => void }) {
  const s = useStyles()
  const { fail } = useApp()
  const [sel, setSel] = useState<string | null>(null)
  // [feature:hhitems]
  // Eine Liste für Buchungen und Inventar; reine Inventar-Kategorien kommen getrennt, weil die Buchungen sie nicht kennen
  const inv = featureOn('hhitems')
  const cats = inv ? [...settings.categories, ...(settings.inventoryOnly ?? [])] : settings.categories
  const save = (list: typeof cats) => api.put(`/api/household/${h.id}/settings`, { categories: list, all: inv }).then(onChanged).catch(fail)
  type Use = 'book' | 'inventory' | 'both'
  const use = (c: Category): Use => c.inventoryOnly ? 'inventory' : c.inventory ? 'both' : 'book'
  const useLabel = (u: Use) => u === 'book' ? t('household|Buchungen') : u === 'inventory' ? t('Inventar') : t('Buchungen und Inventar')
  const setUse = async (c: Category, u: Use) => {
    if (u === use(c)) return
    if (u === 'inventory' && !await askConfirm(t('Nur im Inventar verwenden'),
      t('„{name}“ steht dann bei Buchungen nicht mehr zur Wahl. Vorhandene Buchungen mit dieser Kategorie zeigen „Unbekannt“.', { name: categoryName(cats, c.id) }),
      t('Nur im Inventar'))) return
    save(cats.map(x => x.id !== c.id ? x : { ...x, income: u === 'inventory' ? false : x.income, inventory: u !== 'book', inventoryOnly: u === 'inventory' }))
  }
  // [feature:hhitems:else]
  // const cats = settings.categories
  // const save = (list: typeof cats) => api.put(`/api/household/${h.id}/settings`, { categories: list }).then(onChanged).catch(fail)
  // [/feature:hhitems]
  const current = cats.find(c => c.id === sel)
  const rename = async (id: string) => {
    const name = await askText(t('Kategorie umbenennen'), categoryName(cats, id), t('Name'), t('Umbenennen'))
    if (name) save(cats.map(c => c.id === id ? { ...c, name } : c))
  }
  const cols: AdminCol<typeof cats[number]>[] = [
    pickCol<typeof cats[number], string>({ id: c => c.id, selected: sel, onChange: setSel }),
    { key: 'name', label: () => t('Kategorie'), width: 0, sort: c => categoryName(cats, c.id), render: c => categoryName(cats, c.id) },
    // [feature:hhitems]
    { key: 'income', label: () => t('Art'), width: 120, sort: c => c.inventoryOnly ? 2 : c.income ? 1 : 0, render: c => c.inventoryOnly ? '–' : c.income ? t('Einnahme') : t('Ausgabe') },
    ...(inv ? [{ key: 'use', label: () => t('Verwendung'), width: 220, min: 200, sort: (c: Category) => useLabel(use(c)), render: (c: Category) => c.income
      ? useLabel('book')
      : <Select size="small" value={use(c)} aria-label={t('Verwendung')} onChange={(_, d) => setUse(c, d.value as Use)}>
        {(['book', 'both', 'inventory'] as Use[]).filter(u => u !== 'inventory' || c.id !== 'other').map(u => <option key={u} value={u}>{useLabel(u)}</option>)}
      </Select> }] : []),
    // [feature:hhitems:else]
    // { key: 'income', label: () => t('Art'), width: 120, sort: c => c.income ? 1 : 0, render: c => c.income ? t('Einnahme') : t('Ausgabe') },
    // [/feature:hhitems]
    { key: 'kind', label: () => t('Herkunft'), width: 160, sort: c => settings.defaults.includes(c.id) ? 0 : 1, render: c => settings.defaults.includes(c.id) ? t('Mitgeliefert') : t('Eigene') },
  ]
  return <div className={s.page}>
    <PageActions>
      <RibbonButton icon={<Add20Regular />} label={t('Neue Kategorie')} primary onClick={async () => {
        const name = await askText(t('Neue Kategorie'), '', t('Name'), t('Anlegen'))
        if (name) save([...cats, { id: '', name }])
      }} />
      <RibbonButton icon={<Add20Regular />} label={t('Neue Einnahme-Kategorie')} onClick={async () => {
        const name = await askText(t('Neue Einnahme-Kategorie'), '', t('Name'), t('Anlegen'))
        if (name) save([...cats, { id: '', name, income: true }])
      }} />
      {/* [feature:hhitems] */}
      {inv && <RibbonButton icon={<Add20Regular />} label={t('Neue Inventar-Kategorie')} onClick={async () => {
        const name = await askText(t('Neue Inventar-Kategorie'), '', t('Name'), t('Anlegen'))
        if (name) save([...cats, { id: '', name, inventory: true, inventoryOnly: true }])
      }} />}
      {/* [/feature:hhitems] */}
      <RibbonButton icon={<Rename20Regular />} label={t('Umbenennen')} disabled={!current} onClick={() => { if (current) rename(current.id) }} />
      <RibbonButton icon={<Delete20Regular />} label={t('Löschen')} disabled={!current || current.id === 'other'}
        title={current?.id === 'other' ? t('„Sonstiges“ nimmt die Differenz auf und bleibt.') : undefined} onClick={async () => {
          // [feature:hhitems]
          if (!current || !await askConfirm(t('Kategorie löschen'), inv
            ? t('„{name}“ löschen? Buchungen mit dieser Kategorie zeigen dann „Unbekannt“, Gegenstände im Inventar stehen ohne Kategorie da.', { name: categoryName(cats, current.id) })
            : t('„{name}“ löschen? Buchungen mit dieser Kategorie zeigen dann „Unbekannt“.', { name: categoryName(cats, current.id) }), t('Löschen'))) return
          // [feature:hhitems:else]
          // if (!current || !await askConfirm(t('Kategorie löschen'), t('„{name}“ löschen? Buchungen mit dieser Kategorie zeigen dann „Unbekannt“.', { name: categoryName(cats, current.id) }), t('Löschen'))) return
          // [/feature:hhitems]
          save(cats.filter(c => c.id !== current.id)); setSel(null)
        }} />
    </PageActions>
    <ListHead title={t('Kategorien')} count={cats.length} />
    <AdminTable id="household.categories" empty={t('Keine Einträge.')} cols={cols} rows={cats} rowKey={c => c.id} initialSort={{ col: 'name', desc: false }} onRowClick={c => setSel(c.id)} active={sel}
      onRowOpen={c => { setSel(c.id); rename(c.id) }} // [feature:rowdblopen]
    />
    <div className={s.muted}>{t('Pfand ist keine Kategorie, sondern läuft getrennt mit eigenem Saldo. Kategorien der Positionen: zuerst gelernte Artikelnamen (aus deinen Korrekturen), dann die Kategorie des Händlers, dann – wenn freigegeben – die KI; sonst „Unbekannt“.')}</div>
    {/* [feature:hhitems] */}
    {inv && <div className={s.muted}>{t('Die Verwendung legt fest, ob eine Kategorie bei Buchungen, im Inventar oder bei beidem zur Wahl steht.')}</div>}
    {/* [/feature:hhitems] */}
  </div>
}

function MerchantsPage({ h, settings, onChanged }: { h: Household; settings: Settings; onChanged: () => void }) {
  const s = useStyles()
  const { fail } = useApp()
  const [sel, setSel] = useState<string | null>(null)
  const cats = settings.categories
  type Row = { name: string; category: string; own: boolean }
  const rows: Row[] = useMemo(() => {
    const own = Object.entries(settings.merchants).map(([name, category]) => ({ name, category, own: true }))
    const builtin = Object.entries(settings.builtinMerchants).filter(([n]) => !own.some(o => o.name.toLowerCase() === n.toLowerCase())).map(([name, category]) => ({ name, category, own: false }))
    return [...own, ...builtin]
  }, [settings])
  const current = rows.find(r => r.name === sel)
  const save = (map: Record<string, string>) => api.put(`/api/household/${h.id}/settings`, { merchants: map }).then(onChanged).catch(fail)
  const setCat = (r: Row, category: string) => { if (category) save({ ...settings.merchants, [r.name]: category }) }
  const cols: AdminCol<Row>[] = [
    pickCol<Row, string>({ id: r => r.name, selected: sel, onChange: setSel }),
    { key: 'name', label: () => t('Händler'), width: 220, sort: r => r.name, render: r => r.name },
    { key: 'category', label: () => t('Kategorie'), width: 260, sort: r => categoryName(cats, r.category),
      render: r => <FilterSelect size="small" items={categoryItems(cats)} value={r.category} onChange={id => setCat(r, id)} aria-label={t('Kategorie')} /> },
    { key: 'own', label: () => t('Herkunft'), width: 0, sort: r => r.own ? 0 : 1, render: r => r.own ? t('Eigene') : t('Mitgeliefert') },
  ]
  return <div className={s.page}>
    <PageActions>
      <RibbonButton icon={<Add20Regular />} label={t('Neuer Händler')} primary onClick={async () => {
        const name = await askText(t('Neuer Händler'), '', t('Name wie auf dem Bon'), t('Anlegen'))
        if (name?.trim()) { save({ ...settings.merchants, [name.trim()]: 'other' }); setSel(name.trim()) }
      }} />
      <RibbonButton icon={<Delete20Regular />} label={t('Eigene Einstellung löschen')} disabled={!current?.own} onClick={() => {
        if (!current) return
        const next = { ...settings.merchants }
        delete next[current.name]
        save(next); setSel(null)
      }} />
    </PageActions>
    <ListHead title={t('household|Händler')} count={rows.length} />
    <AdminTable id="household.merchants" empty={t('Keine Einträge.')} cols={cols} rows={rows} rowKey={r => r.name} initialSort={{ col: 'name', desc: false }} onRowClick={r => setSel(r.name)} active={sel} />
    <div className={s.muted}>{t('Einkäufe ohne Positionen und Positionen ohne gelernte Kategorie bekommen die Kategorie des Händlers.')}</div>
  </div>
}
