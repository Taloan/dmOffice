import {
  Avatar, Badge, Button, Field, Input, ProgressBar, Radio, RadioGroup, Select, Switch, Tab, TabList, Text, makeStyles, mergeClasses, tokens,
} from '@fluentui/react-components'
import { Link } from '@fluentui/react-components' // [feature:adminapps]
import { Search20Regular } from '@fluentui/react-icons'
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { api, featureOn, fmtSize } from '../api'
import { useApp } from '../App'
import { locale, t } from '../i18n'
import { askConfirm } from '../shell/context'
import { pressable } from '../shell/nav'
import { useAdminDraft } from './draft'
import { ADMIN_FORM_WIDTH } from './AdminPage'
import { SizeInput, quotaText, type AdminUser } from './AdminView'
import { fmtIsoDay } from '../shell/hooks'

// Kennung adminclean: Benutzer als Liste mit Detailbereich (wie Einstellungen → Catchall). Links Name, Anmeldename, Rolle und
// Kontingent, rechts der gewählte Benutzer mit Reitern. Die Aktionen stehen im Menüband der Verwaltung (AdminView).

const useStyles = makeStyles({
  md: { display: 'flex', gap: '20px', alignItems: 'flex-start', flexWrap: 'wrap' },
  // Nie breiter als die Seite: Die Karte rechts gibt nicht nach (dm-card-section: flex-shrink 0)
  left: { flex: '1 1 min(300px, 100%)', minWidth: 0, maxWidth: '380px', display: 'flex', flexDirection: 'column', gap: '8px' },
  right: { flex: '1 1 min(460px, 100%)', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '12px', maxWidth: `${ADMIN_FORM_WIDTH}px` },
  bar: { display: 'flex', gap: '8px', flexWrap: 'wrap' },
  list: { border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, overflow: 'hidden' },
  li: {
    display: 'flex', flexDirection: 'column', gap: '4px', padding: '8px 10px', cursor: 'pointer', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
    ':last-child': { borderBottom: 'none' }, ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
  },
  sel: { backgroundColor: tokens.colorNeutralBackground1Selected, boxShadow: `inset 3px 0 0 ${tokens.colorBrandStroke1}` },
  line: { display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 },
  name: { fontWeight: tokens.fontWeightSemibold, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 },
  muted: { color: tokens.colorNeutralForeground3 },
  small: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  grow: { flex: 1 },
  facts: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', columnGap: '16px', rowGap: '10px', alignItems: 'center', overflowWrap: 'anywhere' },
  label: { color: tokens.colorNeutralForeground3 },
  title: { display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' },
  identity: { flexGrow: 1, minWidth: 0, overflowWrap: 'anywhere' },
  status: { display: 'flex', gap: '6px', flexWrap: 'wrap' },
  tabs: { borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, flexWrap: 'wrap' },
  panel: { display: 'grid', gap: '12px' },
  section: { display: 'grid', gap: '10px', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, padding: '12px' },
  sectionHead: { display: 'grid', gap: '2px' },
  actions: { display: 'flex', flexWrap: 'wrap', gap: '6px' },
})

export interface UsersAdminProps {
  users: AdminUser[]
  meId: string
  picked: string | null
  onPick: (id: string) => void
  defaultQuotaMb: number
  aiConfigured: boolean
  onToggleAdmin: (u: AdminUser) => void
  onPassword: (u: AdminUser) => void
  onReset2fa: (u: AdminUser) => void
  onOidc?: (u: AdminUser) => void
  onLock?: (u: AdminUser) => void
  onUnlock?: (u: AdminUser) => void
  onToggleAi: (u: AdminUser) => void
  onMailOwn?: (u: AdminUser, v: string) => void
  /** mb: null = Vorgabe, 0 = unbegrenzt; false = nicht gespeichert */
  onQuota: (u: AdminUser, mb: number | null) => Promise<boolean>
}

type Filter = 'all' | 'admins' | 'locked' | 'no2fa'

export function UsersAdmin(p: UsersAdminProps) {
  const s = useStyles()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const q = query.trim().toLowerCase()
  const shown = useMemo(() => p.users
    .filter(u => filter === 'all' || (filter === 'admins' && u.isAdmin) || (filter === 'locked' && u.locked) || (filter === 'no2fa' && !u.twoFactor))
    .filter(u => !q || u.login.toLowerCase().includes(q) || (u.displayName ?? '').toLowerCase().includes(q))
    .sort((a, b) => (a.displayName || a.login).localeCompare(b.displayName || b.login, locale)), [p.users, filter, q])
  const user = p.users.find(u => u.id === p.picked) ?? null
  // Ohne Auswahl: der erste Benutzer der Liste
  useEffect(() => { if (!user && shown.length) p.onPick(shown[0].id) }, [user, shown]) // eslint-disable-line react-hooks/exhaustive-deps
  return <div className={s.md}>
    <div className={s.left}>
      <div className={mergeClasses('dm-card dm-filterbar', s.bar)}>
        <Input className={s.grow} contentBefore={<Search20Regular />} placeholder={t('Suchen')} value={query} onChange={(_, d) => setQuery(d.value)} aria-label={t('Benutzer suchen')} />
        <Select value={filter} onChange={(_, d) => setFilter(d.value as Filter)} aria-label={t('Filter')}>
          <option value="all">{t('Alle')}</option>
          <option value="admins">{t('Admins')}</option>
          {featureOn('userlock') && <option value="locked">{t('gesperrt')}</option>}
          <option value="no2fa">{t('ohne 2FA')}</option>
        </Select>
      </div>
      <div className={mergeClasses(s.list, 'dm-card dm-card-own')} role="listbox" aria-label={t('users|Benutzer')}>
        {shown.map(u => <div key={u.id} {...pressable(() => p.onPick(u.id))} onClick={() => p.onPick(u.id)} role="option" aria-selected={u.id === p.picked} className={mergeClasses(s.li, u.id === p.picked && s.sel)}>
          <div className={s.line}>
            <span className={s.name}>{u.displayName || u.login}</span>
            <span className={s.grow} />
            {u.locked && <Badge size="small" color="danger" appearance="tint">{t('gesperrt')}</Badge>}
            {u.isAdmin && <Badge size="small" appearance="tint" color="brand">{t('Admin')}</Badge>}
          </div>
          <div className={s.line}>
            <span className={mergeClasses(s.small, s.grow)}>{u.login}</span>
            <span className={s.small}>{u.files != null ? fmtSize(u.files) : '–'} / {u.fileQuota > 0 ? fmtSize(u.fileQuota) : '∞'}</span>
          </div>
          {u.fileQuota > 0 && u.files != null && <QuotaBar used={u.files} quota={u.fileQuota} />}
        </div>)}
        {shown.length === 0 && <Text className={s.muted} style={{ padding: 10, display: 'block' }}>{t('Keine passenden Benutzer.')}</Text>}
      </div>
      <Text size={200} className={s.muted}>{t('{n} von {all} Benutzern', { n: shown.length, all: p.users.length })}</Text>
    </div>
    <div className={mergeClasses(s.right, 'dm-card dm-card-section dm-card-bare')}>
      {user && <UserDetail key={user.id} {...p} user={user} />}
    </div>
  </div>
}

function QuotaBar({ used, quota }: { used: number; quota: number }) {
  const share = Math.min(1, used / quota)
  return <ProgressBar value={share} thickness="medium" color={share > 0.9 ? 'error' : share > 0.75 ? 'warning' : 'brand'} />
}

const detailTabs = ['general', 'storage', 'mail', 'apps'] as const
type DetailTab = typeof detailTabs[number]

function UserDetail(p: UsersAdminProps & { user: AdminUser }) {
  const s = useStyles()
  const u = p.user
  const prefix = useId()
  const [tab, setTab] = useState<DetailTab>(() => {
    try { return detailTabs.find(v => v === localStorage.getItem('dmoffice.admin.usertab')) ?? 'general' }
    catch { return 'general' }
  })
  const pick = (v: DetailTab) => { setTab(v); try { localStorage.setItem('dmoffice.admin.usertab', v) } catch { /* egal */ } }
  const mail = featureOn('mailserver') || featureOn('mailownaccounts')
  const shownTab = tab === 'mail' && !mail ? 'general' : tab
  const labels = { general: t('Konto & Zugriff'), storage: t('Speicher'), mail: t('E-Mail'), apps: t('Apps') }
  return <>
    <header className={s.title}>
      <Avatar name={u.displayName || u.login} size={40} color="brand" aria-hidden="true" />
      <div className={s.identity}>
        <Text block as="h3" size={500} weight="semibold" style={{ margin: 0 }}>{u.displayName || u.login}</Text>
        <Text size={200} className={s.muted}>{u.login} · {t('Angelegt am {date}', { date: fmtIsoDay(u.created) })}</Text>
      </div>
      <div className={s.status}>
        {featureOn('userlock') && <Badge appearance="tint" color={u.locked ? 'danger' : 'success'}>{u.locked ? t('Gesperrt') : t('Aktiv')}</Badge>}
        <Badge appearance="tint" color={u.isAdmin ? 'brand' : 'informative'}>{u.isAdmin ? t('Administrator') : t('Benutzer')}</Badge>
      </div>
    </header>
    <TabList aria-label={t('Benutzerdetails')} className={s.tabs} selectedValue={shownTab} onTabSelect={(_, d) => pick(d.value as DetailTab)}>
      {detailTabs.filter(v => v !== 'mail' || mail).map(v =>
        <Tab key={v} id={prefix + v} aria-controls={prefix + v + '-panel'} value={v}>{labels[v]}</Tab>)}
    </TabList>
    {detailTabs.filter(v => v !== 'mail' || mail).map(v =>
      <div key={v} id={prefix + v + '-panel'} role="tabpanel" aria-labelledby={prefix + v} hidden={shownTab !== v}>
        {shownTab === v && <div className={s.panel}>
          {v === 'general' && <General {...p} />}
          {v === 'storage' && <Storage {...p} />}
          {v === 'mail' && <Mail {...p} />}
          {v === 'apps' && <Apps {...p} />}
        </div>}
      </div>)}
  </>
}

function DetailSection({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  const s = useStyles()
  const id = useId()
  return <section className={s.section} aria-labelledby={id}>
    <header className={s.sectionHead}>
      <Text as="h4" id={id} weight="semibold" style={{ margin: 0 }}>{title}</Text>
      {description && <Text size={200} className={s.muted}>{description}</Text>}
    </header>
    {children}
  </section>
}

function General({ user: u, meId, onToggleAdmin, onPassword, onReset2fa, onOidc, onLock, onUnlock }: UsersAdminProps & { user: AdminUser }) {
  const s = useStyles()
  const own = u.id === meId
  const oidc = u.oidcLinked ? t('verknüpft') : u.oidcInvite ? t('eingeladen') : u.oidcExpected ? t('vorgemerkt: {name}', { name: u.oidcExpected }) : t('nicht verknüpft')
  const changeRole = async () => {
    const action = u.isAdmin ? t('Administratorrechte entziehen') : t('Administratorrechte vergeben')
    const effect = u.isAdmin
      ? t('{login} kann danach keine Benutzer, Servereinstellungen oder globalen Freigaben mehr verwalten.', { login: u.login })
      : t('{login} kann danach Benutzer, Servereinstellungen und globale Freigaben verwalten.', { login: u.login })
    if (!own && await askConfirm(action, effect, action)) onToggleAdmin(u)
  }
  return <>
    <DetailSection title={t('Rolle')} description={t('Bestimmt, welche Einstellungen der Benutzer verwalten darf.')}>
      <div className={s.facts}><span className={s.label}>{t('Aktuelle Rolle')}</span><span>{u.isAdmin ? t('Administrator') : t('Benutzer')}</span></div>
      {own ? <Text size={200} className={s.muted}>{t('Die eigene Administratorrolle kann hier nicht geändert werden.')}</Text>
        : <div className={s.actions}><Button size="small" onClick={changeRole}>{t('Rolle ändern')}</Button></div>}
    </DetailSection>
    <DetailSection title={t('Anmeldung')} description={t('Zeigt, wie sich der Benutzer bei dmOffice anmelden kann.')}>
      <div className={s.facts}>
        <span className={s.label}>{t('Passwort')}</span><span>{u.noOwnPassword ? t('kein eigenes Passwort') : t('eigenes Passwort')}</span>
        {featureOn('oidc') && <><span className={s.label}>OIDC</span><span>{oidc}</span></>}
        <span className={s.label}>{t('Zwei-Faktor-Anmeldung')}</span>
        <span><Badge color={u.twoFactor ? 'success' : 'informative'} appearance="tint">{u.twoFactor ? t('Aktiv') : t('aus')}</Badge></span>
      </div>
      <div className={s.actions}>
        <Button size="small" onClick={() => onPassword(u)}>{t('Passwort setzen')}</Button>
        {onOidc && <Button size="small" onClick={() => onOidc(u)}>{t('Anmeldung über OIDC')}</Button>}
        {u.twoFactor && <Button size="small" onClick={() => onReset2fa(u)}>{t('2FA zurücksetzen')}</Button>}
      </div>
    </DetailSection>
    {featureOn('userlock') && <DetailSection title={t('Kontostatus')}
      description={u.locked ? t('Das Konto ist gesperrt. Die Anmeldung ist deaktiviert.') : t('Das Konto ist aktiv. Der Benutzer kann sich anmelden.')}>
      {own ? <Text size={200} className={s.muted}>{t('Das eigene Konto kann hier nicht gesperrt werden.')}</Text>
        : <div className={s.actions}>
          {u.locked && onUnlock && <Button size="small" onClick={() => onUnlock(u)}>{t('Entsperren')}</Button>}
          {!u.locked && onLock && <Button size="small" onClick={() => onLock(u)}>{t('Konto sperren')}</Button>}
        </div>}
    </DetailSection>}
  </>
}

type QuotaMode = 'default' | 'unlimited' | 'own'

function Storage({ user: u, defaultQuotaMb, onQuota }: UsersAdminProps & { user: AdminUser }) {
  const s = useStyles()
  // Kontingent als Entwurf: „Speichern“ im Menüband
  const draft = useAdminDraft<number | null>(u.fileQuotaMb, async mb => {
    if (mb != null && (Number.isNaN(mb) || mb < 0)) return false
    return onQuota(u, mb)
  })
  const mb = draft.value
  const mode: QuotaMode = mb == null ? 'default' : mb === 0 ? 'unlimited' : 'own'
  const [ownMb, setOwnMb] = useState(u.fileQuotaMb && u.fileQuotaMb > 0 ? u.fileQuotaMb : defaultQuotaMb > 0 ? defaultQuotaMb : 10 * 1024)
  const used = u.files ?? 0
  const effective = mode === 'default' ? defaultQuotaMb : mode === 'unlimited' ? 0 : ownMb
  return <>
    <DetailSection title={t('Belegung und Speicherlimit')}>
      <Field label={t('Kontingent')} hint={t('Umfasst alles, was der Benutzer belegt.')}>
        <RadioGroup value={mode} onChange={(_, d) => draft.set(d.value === 'default' ? null : d.value === 'unlimited' ? 0 : ownMb)}>
          <Radio value="default" label={t('Vorgabe verwenden ({quota})', { quota: quotaText(defaultQuotaMb) })} />
          <Radio value="unlimited" label={t('Unbegrenzt')} />
          <Radio value="own" label={t('Eigenes Kontingent')} />
        </RadioGroup>
      </Field>
      {mode === 'own' && <SizeInput mb={ownMb} onChange={v => { setOwnMb(v); draft.set(v) }} />}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <Text size={200}>{effective > 0 ? t('{used} von {quota} belegt', { used: fmtSize(used), quota: fmtSize(effective * 1024 * 1024) }) : t('{size} belegt, keine Grenze', { size: fmtSize(used) })}</Text>
        {effective > 0 && <QuotaBar used={used} quota={effective * 1024 * 1024} />}
      </div>
    </DetailSection>
    <DetailSection title={t('Datenbank')}>
      <div className={s.facts}>
        <span className={s.label}>{t('Größe')}</span><span>{fmtSize(u.size)}</span>
      </div>
    </DetailSection>
  </>
}

function Mail({ user: u, onMailOwn }: UsersAdminProps & { user: AdminUser }) {
  const s = useStyles()
  return <DetailSection title={t('Mailkonten verwalten')} description={t('Zeigt die für diesen Benutzer verfügbaren E-Mail-Einstellungen.')}>
    <div className={s.facts}>
    </div>
  </DetailSection>
}

interface PluginRights { crm?: string | null; verein?: string | null; website?: boolean | null }
let rightsCache: Promise<Record<string, PluginRights>> | null = null

/** Rechte in den Plugins CRM, Verein und Website je Benutzer (nur zum Ansehen; vergeben werden sie in der jeweiligen App). */
function loadRights(): Promise<Record<string, PluginRights>> {
  rightsCache ??= (async () => {
    const out: Record<string, PluginRights> = {}
    const put = (id: string, v: PluginRights) => { out[id] = { ...out[id], ...v } }
    let on: string[] = []
    try { on = (await api.get<{ plugins: { key: string; on: boolean; loaded: boolean }[] }>('/api/admin/plugins')).plugins.filter(x => x.on && x.loaded).map(x => x.key) } catch { return out }
    await Promise.all([
      on.includes('crm') && api.get<{ id: string; role: string | null }[]>('/api/crm/access').then(r => r.forEach(x => put(x.id, { crm: x.role ?? null }))).catch(() => {}),
      on.includes('verein') && api.get<{ id: string; role: string | null }[]>('/api/verein/access').then(r => r.forEach(x => put(x.id, { verein: x.role ?? null }))).catch(() => {}),
      on.includes('website') && api.get<{ id: string; edit: boolean }[]>('/api/website/editors').then(r => r.forEach(x => put(x.id, { website: x.edit }))).catch(() => {}),
    ])
    return out
  })()
  return rightsCache
}

const crmRole = (r: string | null | undefined) => r === 'edit' ? t('bearbeiten') : r === 'read' ? t('lesen') : t('kein Zugriff')
const vereinRole = (r: string | null | undefined) => ({ vorstand: t('Vorstand'), kasse: t('Kasse'), pruefer: t('Kassenprüfung'), schrift: t('Schriftführung'), abteilung: t('Abteilungsleitung') } as Record<string, string>)[r ?? ''] ?? t('kein Zugriff')

// [feature:adminapps]
const appsOn = featureOn('adminapps') && featureOn('adminclean') && featureOn('adminribbon')
const appLink = (key: string, label: string) => appsOn ? <Link href={'#/admin/app-' + key + '/p:' + key + ':access'}>{label}</Link> : label
// [/feature:adminapps]

function Apps({ user: u, aiConfigured, onToggleAi }: UsersAdminProps & { user: AdminUser }) {
  const s = useStyles()
  const { fail } = useApp()
  const [rights, setRights] = useState<Record<string, PluginRights> | null>(null)
  useEffect(() => { rightsCache = null; loadRights().then(setRights).catch(fail) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const r = rights?.[u.id]
  const any = !!rights && Object.values(rights).some(x => x.crm !== undefined || x.verein !== undefined || x.website !== undefined)
  const none = !!rights && !aiConfigured && r?.crm === undefined && r?.verein === undefined && r?.website === undefined
  return <DetailSection title={t('Verfügbare Module')} description={t('Freigaben für KI und installierte Apps.')}>
    {none && <Text size={200} className={s.muted}>{t('Sobald KI oder eine App mit Freigaben je Benutzer eingerichtet ist, erscheint sie hier.')}</Text>}
    <div className={s.facts}>
      {aiConfigured && <><span className={s.label}>{t('KI')}</span>
      <span>
        <Switch checked={!!u.aiAllowed} label={u.aiAllowed ? t('darf die KI nutzen') : t('ohne KI')}
          onChange={() => onToggleAi(u)} style={{ marginLeft: -8 }} /></span></>}
      {/* [feature:adminapps] */}
      {/* Mit adminapps führt der Name auf den Reiter Zugriff der App in der Verwaltung */}
      {/* [feature:modgroups] */}
      {r?.crm !== undefined && <><span className={s.label}>{appLink('crm', featureOn('modgroups') ? 'Sales' : 'CRM')}</span><span>{crmRole(r.crm)}</span></>}
      {/* [feature:modgroups:else] */}
      {/* {r?.crm !== undefined && <><span className={s.label}>{appLink('crm', 'CRM')}</span><span>{crmRole(r.crm)}</span></>} */}
      {/* [/feature:modgroups] */}
      {r?.verein !== undefined && <><span className={s.label}>{appLink('verein', t('Verein'))}</span><span>{vereinRole(r.verein)}</span></>}
      {r?.website !== undefined && <><span className={s.label}>{appLink('website', t('Website'))}</span><span>{r.website ? t('bearbeiten') : t('kein Zugriff')}</span></>}
    </div>
    {any && !appsOn && <Text size={200} className={s.muted}>{t('Die Rechte für CRM, Verein und Website lassen sich in deren Einstellungen vergeben.')}</Text>}
      {/* [feature:adminapps:else] */}
      {/* {r?.crm !== undefined && <><span className={s.label}>CRM</span><span>{crmRole(r.crm)}</span></>} */}
      {/* {r?.verein !== undefined && <><span className={s.label}>{t('Verein')}</span><span>{vereinRole(r.verein)}</span></>} */}
      {/* {r?.website !== undefined && <><span className={s.label}>{t('Website')}</span><span>{r.website ? t('bearbeiten') : t('kein Zugriff')}</span></>} */}
    {/* </div> */}
    {/* {any && <Text size={200} className={s.muted}>{t('Die Rechte für CRM, Verein und Website lassen sich in deren Einstellungen vergeben.')}</Text>} */}
      {/* [/feature:adminapps] */}
  </DetailSection>
}
