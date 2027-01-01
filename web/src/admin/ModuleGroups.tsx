// [feature:modgroups]
import { Badge, Text, tokens } from '@fluentui/react-components'
import { useEffect, useState } from 'react'
import { lang, t } from '../i18n'
import { AdminCards, AdminHeading } from './AdminHeading'
import { AppSwitch, ModuleSwitch, pluginName, type AdminApp, type PluginRow } from './AppsAdmin'

// Kennung modgroups (2.3): ein Begriff „Modul“ mit Zusatz. In der Leiste der Verwaltung steht der Abschnitt „Module“ mit den
// Zwischenüberschriften Standard, Business und Community; darunter nur aktivierte Module. Ein Klick auf eine Zwischenüberschrift
// öffnet ihre Kartenseite mit allen Modulen der Gruppe und ihren Schaltern.

export type ModGroup = 'standard' | 'business' | 'community'

export const MOD_GROUPS: { key: ModGroup; page: string; short: () => string; title: () => string; hint: () => string }[] = [
  { key: 'standard', page: 'mods-standard', short: () => t('modgroup|Standard'), title: () => t('Module (Standard)'),
    hint: () => t('Module (Standard) werden mit dem Server geliefert. Ein aktiviertes Modul steht allen Benutzern zur Verfügung. Ist ein Modul deaktiviert, fehlt es in Web und App, und seine Hintergrundarbeit ruht; gespeicherte Inhalte bleiben erhalten.') },
  { key: 'business', page: 'mods-business', short: () => t('Business'), title: () => t('Module (Business)'),
    hint: () => t('Module (Business) stammen von dmOffice und tragen das Siegel. Sie dürfen als eigener Serverdienst laufen. Ist ein solches Modul deaktiviert, bleiben seine Daten erhalten.') },
  { key: 'community', page: 'mods-community', short: () => t('Community'), title: () => t('Module (Community)'),
    hint: () => t('Module (Community) kann jeder entwickeln. Sie laufen mit den Rechten des Benutzers in Web und App, ohne eigenen Serverdienst.') },
]

/** Gruppe eines Moduls: eingebaute Module sind Standard, Module mit dem Siegel von dmOffice Business, alle anderen Community. */
export const modGroupOf = (app: AdminApp): ModGroup => !app.plugin ? 'standard' : app.plugin.signer === 'dmOffice' ? 'business' : 'community'

/** Kurzbeschreibung der Module (Standard); Module (Business) und (Community) bringen ihre eigene mit. */
const DESC: Record<string, () => string> = {
  audio: () => t('Musik und Hörbücher aus deinen Ordnern hören, mit Wiedergabelisten und Merkpunkten.'),
  coach: () => t('Ernährung und Bewegung festhalten, Mahlzeiten per Foto erfassen.'),
  dms: () => t('Dokumentenmanagementsystem: Dokumente scannen, Text erkennen, nach Korrespondent und Typ ablegen.'),
  finance: () => t('Konten, Belege, Rechnungen und Buchhaltung bis zur EÜR.'),
  household: () => t('Kasse, Verträge und Inventar des Haushalts.'),
  helpdesk: () => t('Anfragen als Tickets bearbeiten, mit Wissen und Textbausteinen.'),
  projects: () => t('Aufgaben und Abläufe gemeinsam planen.'),
  headlines: () => t('Nachrichten zu deinen Themen sammeln und aussortieren.'),
  journal: () => t('Tageseinträge mit Stimmung, Ort, Wetter und Bildern.'),
  gallery: () => t('Fotos und Videos ansehen, ordnen und bearbeiten.'),
  emergency: () => t('Vertrauenspersonen erhalten im Notfall Zugriff auf Freigegebenes.'),
  files: () => t('Dateien ablegen, teilen und auf Geräten synchronisieren.'),
  office: () => t('Word-, Excel- und PowerPoint-Dateien mit einem eigenen Office-Server im Browser bearbeiten.'),
}

/** Kennzeichen eines Moduls: Gruppe und bei Business das Siegel. */
export function ModuleBadges({ app }: { app: AdminApp }) {
  const g = modGroupOf(app)
  return <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
    <Badge appearance="outline" color="informative">{g === 'standard' ? t('Modul (Standard)') : g === 'business' ? t('Modul (Business)') : t('Modul (Community)')}</Badge>
    {g === 'business' && <Badge appearance="outline" color="success">{t('Siegel: dmOffice')}</Badge>}
  </span>
}

const muted = { color: tokens.colorNeutralForeground3 }

export function ModuleCard({ app, version, plugins, onChanged }: { app: AdminApp; version: string; plugins: PluginRow[]; onChanged: () => void }) {
  const p = app.plugin
  const desc = p ? p.description?.[lang] ?? p.description?.de : DESC[app.id]?.()
  const needs = p ? p.requires.map(k => k === 'mail' ? t('E-Mail') : (() => { const x = plugins.find(y => y.key === k); return x ? pluginName(x) : k })())
    : []
  return <div className="dm-card dm-card-pad" style={{ display: 'flex', gap: 16, alignItems: 'flex-start', flexWrap: 'wrap', maxWidth: 1100, boxSizing: 'border-box', opacity: app.on ? 1 : 0.75 }}>
    <div style={{ flex: '1 1 320px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <Text weight="semibold" size={400}>{app.label}</Text>
        {(p?.version ?? version) && <Text size={200} style={muted}>{p?.version ?? version}</Text>}
      </div>
      {desc && <Text>{desc}</Text>}
      {needs.length > 0 && <Text size={200} style={muted}>{t('Voraussetzungen: {list}', { list: needs.join(', ') })}</Text>}
    </div>
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
      <ModuleBadges app={app} />
      {app.kind === 'module'
        ? <ModuleSwitch app={app} stateLabel onChanged={onChanged} />
        : <AppSwitch name={app.label} on={!!app.on} plugin={p} plugins={plugins} stateLabel onChanged={onChanged} />}
    </div>
  </div>
}

/** Kartenseite einer Gruppe: Erklärung, dann jedes Modul mit Version, Beschreibung, Kennzeichen und Schalter. */
export function ModuleCards({ group, apps, plugins, onChanged }: { group: ModGroup; apps: AdminApp[] | null; plugins: PluginRow[]; onChanged: () => void }) {
  const g = MOD_GROUPS.find(x => x.key === group)!
  const [version, setVersion] = useState('')
  useEffect(() => { fetch('/api/health').then(r => r.json()).then(r => { const v = String(r.version ?? '').split('-')[0]; setVersion(/^\d/.test(v) ? v : '') }).catch(() => {}) }, [])
  // Immer aktive Module (Ablage, Galerie, Office) lassen sich nicht schalten und fehlen deshalb in der Auflistung.
  const list = (apps ?? []).filter(a => modGroupOf(a) === group && !a.fixed)
  return <>
    <AdminCards><AdminHeading first hint={g.hint()}>{g.title()}</AdminHeading></AdminCards>
    {list.map(a => <ModuleCard key={a.key} app={a} version={group === 'standard' ? version : ''} plugins={plugins} onChanged={onChanged} />)}
    {apps && !list.length && group === 'community' && <Text style={muted}>{t('Hier erscheinen die mitgelieferten Module (Community), zum Beispiel ein Markdown-Viewer.')}</Text>}
  </>
}
// [/feature:modgroups]
