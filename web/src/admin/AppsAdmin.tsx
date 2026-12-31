// [feature:adminapps]
import { Badge, Link, Switch, Text, tokens } from '@fluentui/react-components'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { api, featureOn } from '../api'
import { useApp } from '../App'
import { lang, t } from '../i18n'
import { askConfirm } from '../shell/context'
import { moduleName, type ModuleState } from '../settings/ModuleSettings'
import { moduleRename } from '../plugins/registry' // [feature:modgroups]
import { AdminCards, AdminHeading } from './AdminHeading'
import { useAdminDraft } from './draft'

// Kennung adminapps (2.3): Verwaltung → Apps, eine Seite je App (Modul, eingebaute App oder Plugin mit Oberfläche).
// Oben der Schalter „{App} aktiviert“ und ein Kennzeichen, darunter die Reiter mit der Konfiguration der App.

export interface PluginRow {
  key: string; version: string | null; api: number | null; label: Record<string, string> | null; description: Record<string, string> | null
  core: string | null; requires: string[]; server: boolean; web: boolean; signer: string | null; loaded: boolean; problem: string | null; on: boolean
}

export interface AdminApp {
  /** Seitenschlüssel in der Verwaltung (#/admin/app-crm) */
  key: string
  id: string
  label: string
  kind: 'module' | 'core' | 'plugin'
  module?: ModuleState
  plugin?: PluginRow
  // [feature:modgroups]
  /** Aktiviert (Leiste zeigt nur Aktiviertes); fixed: immer aktiv, ohne Schalter */
  on?: boolean
  fixed?: boolean
  // [/feature:modgroups]
}


interface EngineState { builtIn: boolean; external: boolean; on: boolean; running: boolean }

// [feature:modgroups]
export const pluginName = (p: PluginRow) => moduleRename(p.key) ?? (p.key === 'mailserver' ? t('Mailserver-Verwaltung') : p.label?.[lang] ?? p.label?.de ?? p.key)
// [feature:modgroups:else]
// export const pluginName = (p: PluginRow) => p.key === 'mailserver' ? t('Mailserver-Verwaltung') : p.label?.[lang] ?? p.label?.de ?? p.key
// [/feature:modgroups]

/** Eingebaute Apps ohne eigenen Hauptschalter: nur mit Inhalt auf ihrer Seite. */
const CORE: { id: string; label: () => string; on: () => boolean }[] = [
  { id: 'gallery', label: () => t('Galerie'), on: () => true },
  { id: 'office', label: () => t('Office'), on: () => featureOn('office') },
  { id: 'emergency', label: () => t('Notfallzugang'), on: () => featureOn('emergency') },
]

/** Alle Apps auf diesem Server; null, solange die Liste lädt. plugins: alle gefundenen Plugins (auch ohne Oberfläche). */
export function useAdminApps(active: boolean) {
  const { fail } = useApp()
  const [modules, setModules] = useState<ModuleState[] | null>(null)
  const [plugins, setPlugins] = useState<PluginRow[] | null>(null)
  const [engine, setEngine] = useState<EngineState | null>(null)
  const reload = useCallback(() => {
    if (!active) return
    api.get<ModuleState[]>('/api/admin/modules').then(setModules).catch(fail)
    if (featureOn('plugins')) api.get<{ plugins: PluginRow[] }>('/api/admin/plugins').then(r => setPlugins(r.plugins)).catch(fail)
    else setPlugins([])
    api.get<EngineState>('/api/admin/photo-engine').then(setEngine).catch(() => setEngine(null))
  }, [active]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { reload() }, [reload])
  if (!modules || !plugins) return { apps: null, plugins: plugins ?? [], engine, reload }
  // [feature:modgroups]
  // Alle Module mit ihrem Stand; Galerie, Ablage und Office sind immer aktiv, der Notfallzugang ist ein schaltbares Modul
  if (featureOn('modgroups')) {
    const fixed: { id: string; label: string; on: boolean }[] = [
      { id: 'gallery', label: t('Galerie'), on: true },
      { id: 'files', label: t('area|Ablage'), on: featureOn('filearea') },
      { id: 'office', label: t('Office'), on: featureOn('office') },
    ]
    const all: AdminApp[] = [
      ...modules.filter(m => m.released).map(m => ({ key: 'app-' + m.id, id: m.id, label: moduleName(m.id), kind: 'module' as const, module: m, on: m.on,
      })),
      ...fixed.filter(c => c.on).map(c => ({ key: 'app-' + c.id, id: c.id, label: c.label, kind: 'core' as const, on: true, fixed: true })),
      ...plugins.filter(p => p.loaded).map(p => ({ key: 'app-' + p.key, id: p.key, label: pluginName(p), kind: 'plugin' as const, plugin: p, on: p.on })),
    ].sort((a, b) => a.label.localeCompare(b.label, lang))
    return { apps: all, plugins, engine, reload }
  }
  // [/feature:modgroups]
  const apps: AdminApp[] = [
    ...modules.filter(m => m.released).map(m => ({ key: 'app-' + m.id, id: m.id, label: moduleName(m.id), kind: 'module' as const, module: m })),
    ...CORE.filter(c => c.on() && (c.id !== 'gallery' || featureOn('lenslib') || !!engine?.builtIn || !!engine?.external))
      .map(c => ({ key: 'app-' + c.id, id: c.id, label: c.label(), kind: 'core' as const })),
    ...plugins.filter(p => p.loaded && p.web && p.key !== 'mailserver')
      .map(p => ({ key: 'app-' + p.key, id: p.key, label: pluginName(p), kind: 'plugin' as const, plugin: p })),
  ].sort((a, b) => a.label.localeCompare(b.label, lang))
  return { apps, plugins, engine, reload }
}

const offText = (list: string) => t('Ausgeschaltet wird: {list}. Was ausgeschaltet ist, fehlt in Web und App für alle Benutzer, seine Hintergrundarbeit ruht. Gespeicherte Inhalte bleiben erhalten.', { list })
// [feature:modgroups]
/** Rückfrage vor dem Deaktivieren */
const askOff = (list: string) => featureOn('modgroups')
  ? askConfirm(t('Deaktivieren?'), t('Deaktiviert wird: {list}. Ein deaktiviertes Modul fehlt in Web und App für alle Benutzer, und seine Hintergrundarbeit ruht. Gespeicherte Inhalte bleiben erhalten.', { list }), t('Deaktivieren'))
  : askConfirm(t('Ausschalten?'), offText(list), t('Ausschalten'))
// [/feature:modgroups]

/** Plugin ein- oder ausschalten: beim Einschalten zuerst die vorausgesetzten Plugins, beim Ausschalten auch die davon abhängigen. */
async function switchPlugin(p: PluginRow, on: boolean, all: PluginRow[]) {
  const byKey = (k: string) => all.find(x => x.key === k)
  const order = on
    ? [...p.requires.map(byKey).filter((x): x is PluginRow => !!x && !x.on), p]
    : [...all.filter(x => x.on && x.requires.includes(p.key)), p]
  for (const x of order) await api.put(`/api/admin/plugins/${encodeURIComponent(x.key)}`, { on })
  return order
}

/** Was beim Ausschalten mit ausgeschaltet wird (abhängige Plugins). */
const offList = (p: PluginRow, all: PluginRow[]) => [p, ...all.filter(x => x.on && x.requires.includes(p.key))].map(pluginName)

/** Schalter „{App} aktiviert“ für Module und Plugins; bei Seiten mit „Speichern“ im Menüband gilt er erst danach. */
export function AppSwitch({ name, on, plugin, plugins, onChanged, stateLabel }: { name: string; on: boolean; plugin?: PluginRow; plugins?: PluginRow[]; onChanged: () => void; stateLabel?: boolean }) {
  const { fail, notify, refreshMe } = useApp()
  const [busy, setBusy] = useState(false)
  const commit = async (next: boolean) => {
    setBusy(true)
    try {
      if (plugin) {
        const done = await switchPlugin(plugin, next, plugins ?? [])
        // [feature:modgroups]
        if (featureOn('modgroups')) notify(next ? t('{name} aktiviert', { name: done.map(pluginName).join(', ') }) : t('{name} deaktiviert', { name: done.map(pluginName).join(', ') }),
          t('Die Leiste der Apps ändert sich nach dem Neuladen der Seite.'))
        else
        // [/feature:modgroups]
        notify(next ? t('{name} eingeschaltet', { name: done.map(pluginName).join(', ') }) : t('{name} ausgeschaltet', { name: done.map(pluginName).join(', ') }),
          t('Die Leiste ändert sich nach dem Neuladen der Seite.'))
      }
      onChanged()
      refreshMe()
      return true
    } catch (e) { fail(e); onChanged(); return false } finally { setBusy(false) }
  }
  // [feature:modgroups]
  const ask = (from: boolean, to: boolean) => !from || to ? Promise.resolve(true) : askOff(plugin ? offList(plugin, plugins ?? []).join(', ') : name)
  // [feature:modgroups:else]
  // const ask = (from: boolean, to: boolean) => !from || to ? Promise.resolve(true)
  //   : askConfirm(t('Ausschalten?'), offText(plugin ? offList(plugin, plugins ?? []).join(', ') : name), t('Ausschalten'))
  // [/feature:modgroups]
  const draft = useAdminDraft<boolean>(on, commit, async (from, to) => ask(from, to))
  const shown = draft.on ? draft.value : on
  return <Switch checked={shown} disabled={busy} label={stateLabel ? (shown ? t('Aktiviert') : t('Deaktiviert')) : t('{name} aktiviert', { name: plugin ? pluginName(plugin) : name })}
    onChange={async (_, d) => {
      if (draft.on) { draft.set(d.checked); return }
      if (await ask(on, d.checked)) await commit(d.checked)
    }} />
}

/** Schalter eines Moduls (PUT /api/admin/modules). */
export function ModuleSwitch({ app, onChanged, stateLabel }: { app: AdminApp; onChanged: () => void; stateLabel?: boolean }) {
  const { fail, refreshMe } = useApp()
  const [busy, setBusy] = useState(false)
  const on = app.module!.on
  const commit = async (next: boolean) => {
    setBusy(true)
    try { await api.put<ModuleState[]>('/api/admin/modules', { id: app.id, on: next }); refreshMe(); onChanged(); return true }
    catch (e) { fail(e); return false } finally { setBusy(false) }
  }
  // [feature:modgroups]
  const ask = (from: boolean, to: boolean) => !from || to ? Promise.resolve(true) : askOff([app.label,
  ].join(', '))
  // [feature:modgroups:else]
  // const ask = (from: boolean, to: boolean) => !from || to ? Promise.resolve(true) : askConfirm(t('Ausschalten?'), offText(app.label), t('Ausschalten'))
  // [/feature:modgroups]
  const draft = useAdminDraft<boolean>(on, commit, ask)
  const shown = draft.on ? draft.value : on
  return <Switch checked={shown} disabled={busy} label={stateLabel ? (shown ? t('Aktiviert') : t('Deaktiviert')) : t('{name} aktiviert', { name: app.label })}
    onChange={async (_, d) => {
      if (draft.on) { draft.set(d.checked); return }
      if (await ask(on, d.checked)) await commit(d.checked)
    }} />
}

/** Kennzeichen im Kopf: internes Modul oder Plugin mit Version und Siegel. */
export function AppBadges({ app }: { app: AdminApp }) {
  const p = app.plugin
  if (!p) return <Badge appearance="outline" color="informative">{t('Internes Modul')}</Badge>
  return <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
    <Badge appearance="outline" color="informative">{p.version ? t('Plugin {version}', { version: p.version }) : t('Plugin')}</Badge>
    <Badge appearance="outline" color="success">{p.signer === 'dmOffice' ? t('Siegel: dmOffice') : t('Siegel: Betreiber')}</Badge>
  </span>
}

/** Kopf einer App-Seite: Kennzeichen und (bei Modulen und Plugins) der Hauptschalter. */
export function AppHead({ app, plugins, onChanged }: { app: AdminApp; plugins: PluginRow[]; onChanged: () => void }) {
  return <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', margin: '2px 0 4px' }}>
    <AppBadges app={app} />
    {app.kind === 'module' && <ModuleSwitch key={app.key} app={app} onChanged={onChanged} />}
    {app.kind === 'plugin' && <AppSwitch key={app.key} name={app.label} on={app.plugin!.on} plugin={app.plugin} plugins={plugins} onChanged={onChanged} />}
  </div>
}

/** Reiter „Info“ eines Plugins: Beschreibung, Version, Siegel, Voraussetzungen. */
export function PluginInfo({ plugin: p, plugins }: { plugin: PluginRow; plugins: PluginRow[] }) {
  const muted = { color: tokens.colorNeutralForeground3 }
  const desc = p.description?.[lang] ?? p.description?.de
  const needs = p.requires.map(k => plugins.find(x => x.key === k)).filter((x): x is PluginRow => !!x)
  const row = (label: string, value: ReactNode) => <><Text style={muted}>{label}</Text><Text>{value}</Text></>
  return <AdminCards>
    <AdminHeading first hint={desc || undefined}>{pluginName(p)}</AdminHeading>
    <div style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', columnGap: 16, rowGap: 6 }}>
      {row(t('Version'), p.version ?? '–')}
      {row(t('Siegel'), p.signer === 'dmOffice' ? 'dmOffice' : t('Betreiber'))}
      {p.api != null && row(t('API-Stufe'), p.api)}
      {needs.length > 0 && row(t('Voraussetzungen'), <span style={{ display: 'inline-flex', gap: 8, flexWrap: 'wrap' }}>
        {needs.map(n => <Link key={n.key} href={'#/admin/app-' + n.key} inline>{pluginName(n)}</Link>)}</span>)}
      {row(t('Schlüssel'), p.key)}
    </div>
  </AdminCards>
}


/** Galerie → Einstellungen: Photo-Engine an/aus (wie bisher unter Module). */
export function PhotoEngineAdmin({ engine, onChanged }: { engine: EngineState; onChanged: () => void }) {
  const { fail } = useApp()
  const [busy, setBusy] = useState(false)
  const commit = async (on: boolean) => {
    setBusy(true)
    try { await api.put<EngineState>('/api/admin/photo-engine', { on }); onChanged(); return true } catch (e) { fail(e); return false } finally { setBusy(false) }
  }
  const ask = (from: boolean, to: boolean) => !from || to ? Promise.resolve(true) : askConfirm(t('Ausschalten?'), offText(t('Photo-Engine')), t('Ausschalten'))
  const draft = useAdminDraft<boolean>(engine.on, commit, ask, engine.external)
  const shown = draft.on ? draft.value : engine.on
  return <AdminCards>
    <AdminHeading first hint={engine.external ? t('dmOffice verwendet eine Photo-Engine auf einem anderen Rechner (PHOTO_ENGINE_URL).')
      : t('Rechnet auf diesem Server die RAW-Entwicklung und Bearbeitungsvorschläge. Ist die Photo-Engine deaktiviert, fehlen diese Funktionen. Fotos ohne RAW lassen sich weiter bearbeiten.')}>{t('Photo-Engine')}</AdminHeading>
    {!engine.external && <Switch checked={shown} disabled={busy} label={t('Photo-Engine aktiviert')}
      onChange={async (_, d) => {
        if (draft.on) { draft.set(d.checked); return }
        if (await ask(engine.on, d.checked)) await commit(d.checked)
      }} />}
  </AdminCards>
}
// [/feature:adminapps]
