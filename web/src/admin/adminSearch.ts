// Suche über Kastenüberschriften und Hinweise: Einstellungen und Verwaltung (Kennung adminapps)
import { t } from '../i18n'
import { featureOn } from '../api'

/** Suchtext: deutsch und in der gewählten Sprache, klein geschrieben */
export const searchText = (list: string[]) => list.map(w => w + ' ' + t(w)).join(' ').toLowerCase()

/** Überschriften der Kästen je Einstellungsseite (Seitenschlüssel wie in SettingsView) */
export const SETTINGS_WORDS: Record<string, string[]> = {
  'security': ['Passwort ändern', 'Zwei-Faktor-Anmeldung', 'Sitzungen', 'Sicherheitsprotokoll', 'Konto löschen'],
  'emergency': ['So läuft ein Notfall ab', 'Deine Notfallpakete'],
  'plainbackup': ['Zeitplan und Aufbewahrung'],
  'devices': ['Handy-App koppeln', 'App-Passwörter'],
  'language': ['Sprache und Formate', 'Zeitzone'],
  'appearance': ['Modus auswählen', 'Designs'],
  'notifications': ['Mich benachrichtigen über', 'Desktop-Benachrichtigungen', 'Auch bei geschlossenem Fenster'],
  'install': ['Als PWA installieren', 'Programm für Links', 'Android-App (APK)'],
  'search': ['Suchbereich', 'Suchergebnisse', 'Inhalte von Anhängen und Dateien'],
  'list': ['Abstände'],
  'pane': ['Als gelesen markieren', 'Mails ohne Formatierung', 'Beim Öffnen eines Ordners'],
  'attach': ['Beim Speichern von Anhängen'],
  'folders': ['Ordner sortieren'],
  'compose': ['Nachrichtenformat', 'Antworten oder Allen antworten'],
  'smart': ['Nachfassen'],
  'openpgp': ['Eigene Schlüssel', 'Kontaktschlüssel'],
  // [feature:fraudshare]
  'junk': ['Grenzwerte', 'Spamlisten', 'Sichere Absender für Bilder', 'Fraud & Junk Prevention', 'Phishing melden', 'Betrug'],
  // [feature:fraudshare:else]
  // 'junk': ['Grenzwerte', 'Spamlisten', 'Sichere Absender für Bilder'],
  // [/feature:fraudshare]
  'calview': ['Kalenderdarstellung', 'Arbeitszeit'],
  'events': ['Standarderinnerung', 'Einladungen', 'Importieren und exportieren'],
  'chat': ['Profilbild'],
  'chat-share': ['Was der Empfänger mit Anhängen darf', 'Wenn du etwas nur zeigst', 'Wenn du etwas aus dem Chat bei dir speicherst'],
  'chat-privacy': ['Auch bei geschlossenem Fenster', 'Lesebestätigungen', 'Ruhezeiten'],
  'chat-pukki': ['Wetter und Schlagzeilen im Morgenüberblick', 'So sieht Pukki aus', 'Was Pukki von mir gelernt hat'],
  'people': ['Importieren und exportieren', 'Adressvorschläge'],
  'recipescan': ['Texterkennung'],
  'coach-profile': ['Über dich', 'Deine Tagesziele', 'Ernährung', 'Bewegung und Trinken'],
  'coach-connections': ['Garmin'],
  'files-comfort': ['Ordner-Tabs', 'Adresszeile', 'Tastatur', 'Zwei Fenster', 'Oberer Bereich', 'Ordnerbaum'],
  'gallery-tile': ['Kopfzeile der Kachel'],
  'gallery-lens': ['Einmessen', 'Ergebnis je Brennweite'],
  'gallery-xmp': ['XMP'],
  'dms-sources': ['Dateiordner', 'Mailordner'],
  'dms-profiles': ['Rolle im Dateinamen'],
  'dms-assign': ['KI beim Import', 'Texterkennung'],
  'finance-company': ['Angaben auf Belegen', 'E-Rechnung'],
  'finance-numbers': ['Belegnummern', 'Fristen'],
  'finance-filing': ['Angebot', 'Auftragsbestätigung', 'Rechnung', 'Stornorechnung'],
  'helpdesk-me': ['Anzeigename gegenüber Kunden'],
  'gatekeeper': ['GateKeeper', 'Zähler', 'Filterlisten', 'Auf dem Handy'],
  'gatekeeper-rules': ['Adresse prüfen', 'Eigene Regeln'],
  'gatekeeper-stats': ['Gesperrte Adressen', 'Verlauf'],
  'general': ['Website', 'Blog', 'Sprachen', 'Suchmaschinen und Teilen', 'Eigener Code'],
  'finance-mail': ['Absender', 'Text', 'Anhänge'],
}

/** Zusätzliche Begriffe der Einstellungsseiten, die in keiner Überschrift stehen */
const SETTINGS_EXTRA: Record<string, string[]> = {
  files: ['Kontingent'],
  accounts: ['Postfach', 'Mailkonto', 'IMAP', 'SMTP'],
}

/** Suchwörter einer Einstellungsseite */
export const settingsWords = (key: string) => searchText([...(SETTINGS_WORDS[key] ?? []), ...(SETTINGS_EXTRA[key] ?? [])])

export interface AdminIndexEntry {
  page: string
  sub?: string
  /** Seite und Reiter für Treffer außerhalb der Verwaltung */
  title: () => string
  tab?: () => string
  words: string[]
  on?: () => boolean
}

/** Kastenüberschriften und Begriffe aus den Hinweisen je Seite und Reiter der Verwaltung; on wie die Seite in AdminView (sonst fänden
 * die Einstellungen Seiten, die es nicht gibt, z. B. in dmOffice Desktop) */
export const ADMIN_INDEX: AdminIndexEntry[] = [
  { page: 'users', title: () => t('users|Benutzer'), words: ['Benutzer', 'Konto & Zugriff', 'Rolle', 'Administrator', 'Anmeldung', 'Passwort setzen', 'Zwei-Faktor-Anmeldung', 'Kontostatus', 'Sperren', 'Kontingent', 'Eigenes Kontingent', 'Mailkonten verwalten', 'Postfach', 'Verfügbare Module'], on: () => featureOn('usermgmt') },
  { page: 'sso', title: () => t('Anmeldung (OIDC)'), words: ['Anmeldung über Identitätsanbieter (SSO)', 'OpenID Connect', 'Keycloak', 'Aussteller-Adresse (Issuer)'], on: () => featureOn('oidc') },
  { page: 'quota', sub: 'quota', title: () => t('Kontingente'), tab: () => t('Kontingente'), words: ['Kontingent (Vorgabe)', 'Speicherplatz', 'unbegrenzt'], on: () => featureOn('usermgmt') },
  { page: 'quota', sub: 'keep', title: () => t('Kontingente'), tab: () => t('Aufbewahrung'), words: ['Aufbewahrung', 'Frühere Versionen', 'Papierkorb', 'Freigabelinks', 'Herunterladen als ZIP'], on: () => featureOn('usermgmt') },
  { page: 'storage', title: () => t('Storage Extender'), words: ['Storage Extender', 'Ziel', 'Belegung', 'Speicherplatz', 'Auslagern'], on: () => featureOn('extender') },
  { page: 'backup', sub: 'overview', title: () => t('Backup'), tab: () => t('Übersicht'), words: ['Backup-Status', 'Hauptschlüssel aufbewahren', 'DMOFFICE_MASTER_KEY', 'Wiederherstellung'], on: () => featureOn('backup') },
  { page: 'backup', sub: 'core', title: () => t('Backup'), tab: () => t('Core-Backup'), words: ['Core-Backup', 'Datenbanken', 'Zeitplan', 'Versionen aufbewahren', 'WebDAV', 'SFTP', 'S3'], on: () => featureOn('backup') },
  { page: 'backup', sub: 'files', title: () => t('Backup'), tab: () => t('Files-Backup'), words: ['Files-Backup', 'Dateien', 'Haltedauer'], on: () => featureOn('backup') },
  { page: 'backup', sub: 'export', title: () => t('Backup'), tab: () => t('Benutzer-Datenexport'), words: ['Benutzer-Datenexport', 'Datenexport'], on: () => featureOn('backup') },
  { page: 'mounts', sub: 'server', title: () => t('Mounts'), tab: () => t('Server-Mounts'), words: ['Server-Mounts', 'Mounts', 'Externe Ordner'], on: () => featureOn('servermounts') },
  { page: 'mounts', sub: 'users', title: () => t('Mounts'), tab: () => t('Benutzer-Mounts'), words: ['Benutzer-Mounts', 'Mounts', 'Externe Ordner'], on: () => featureOn('servermounts') },
  // [feature:fraudshare]
  { page: 'mail', sub: 'spam', title: () => t('E-Mail'), tab: () => t('Spamlisten'), words: ['Spamlisten', 'Spamhaus', 'Gemeinsames Junk-Wissen', 'Junk', 'Fraud & Junk Prevention', 'Phishing'] },
  // [feature:fraudshare:else]
  // { page: 'mail', sub: 'spam', title: () => t('E-Mail'), tab: () => t('Spamlisten'), words: ['Spamlisten', 'Spamhaus', 'Gemeinsames Junk-Wissen', 'Junk'] },
  // [/feature:fraudshare]
  { page: 'mail', sub: 'rules', title: () => t('E-Mail'), tab: () => t('Erkennungsregeln'), words: ['Zusätzliche Erkennungsregeln', 'Reguläre Ausdrücke', 'SpamAssassin', 'Junk'] },
  // [feature:modgroups]
  // [feature:modgroups:else]
  // { page: 'mail', sub: 'mailserver', title: () => t('E-Mail'), tab: () => t('Mailserver-Verwaltung'), words: ['Mailserver', 'Mailserver-Verwaltung', 'Stalwart', 'Postfach', 'Postfächer', 'Domains', 'Aliasse'] },
  // [/feature:modgroups]
  { page: 'chat', title: () => t('Chat'), words: ['Chat-Nachrichten aufbewahren', 'Ablaufende Inhalte beim Zeigen', 'Standort-Anfragen senden'], on: () => featureOn('chat') },
  { page: 'ai', title: () => t('KI'), words: ['KI-Anbieter', 'Was an die KI geht', 'Pukki', 'Ollama', 'OpenAI', 'Anthropic'] },
  { page: 'gatekeeper', sub: 'lists', title: () => 'GateKeeper', tab: () => t('Filterlisten'), words: ['GateKeeper', 'Bekannte Filterlisten', 'Eingetragene Filterlisten', 'Werbung und Tracking', 'DNS'], on: () => featureOn('gatekeeper') },
  { page: 'gatekeeper', sub: 'settings', title: () => 'GateKeeper', tab: () => t('Einstellungen'), words: ['Statistik', 'Einstellungen'], on: () => featureOn('gatekeeper') },
  // [feature:modgroups]
  { page: 'ext', sub: 'plugins', title: () => t('Erweiterungen'), tab: () => t('Plugins'), words: ['Plugins', 'Siegel'], on: () => featureOn('plugins') && !featureOn('modgroups') },
  { page: 'mods-standard', title: () => t('Module (Standard)'), words: ['Module', 'Modul (Standard)', 'Aktivieren', 'Deaktivieren', 'Galerie', 'Ablage', 'Office', 'Notfallzugang', 'Dokumente', 'DMS'], on: () => featureOn('modgroups') },
  { page: 'mods-business', title: () => t('Module (Business)'), words: ['Module', 'Modul (Business)', 'Siegel', 'Sales', 'CRM', 'Mailadmin', 'Verein', 'Website'], on: () => featureOn('modgroups') && featureOn('plugins') },
  { page: 'mods-community', title: () => t('Module (Community)'), words: ['Module', 'Modul (Community)'], on: () => featureOn('modgroups') && featureOn('plugins') },
  // [feature:modgroups:else]
  // { page: 'ext', sub: 'plugins', title: () => t('Erweiterungen'), tab: () => t('Plugins'), words: ['Plugins', 'Siegel'], on: () => featureOn('plugins') },
  // [/feature:modgroups]
  { page: 'security', sub: 'overview', title: () => t('Sicherheit'), tab: () => t('Übersicht'), words: ['Security Center', 'Zwei-Faktor', 'Abtasten', 'Scanner'], on: () => featureOn('securitycenter') },
  { page: 'security', sub: 'blocks', title: () => t('Sicherheit'), tab: () => t('Sperren und Erlaubt-Liste'), words: ['Gesperrte Adressen', 'Erlaubt-Liste', 'Sperrregeln', 'Netz'], on: () => featureOn('securitycenter') },
  { page: 'security', sub: 'proxies', title: () => t('Sicherheit'), tab: () => t('Reverse-Proxys'), words: ['Reverse-Proxys', 'X-Forwarded-For'], on: () => featureOn('securitycenter') },
  { page: 'security', sub: 'events', title: () => t('Sicherheit'), tab: () => t('Ereignisse'), words: ['Ereignisse', 'Anmeldeversuche'], on: () => featureOn('securitycenter') },
  { page: 'security', sub: 'virus', title: () => t('Sicherheit'), tab: () => t('Virenprüfung'), words: ['Virenprüfung', 'ClamAV', 'Letzte Funde'], on: () => featureOn('securitycenter') && featureOn('clamav') },
  { page: 'security', sub: 'abuse', title: () => t('Sicherheit'), tab: () => 'AbuseIPDB', words: ['AbuseIPDB', 'API-Schlüssel'], on: () => featureOn('securitycenter') },
  { page: 'security', sub: 'settings', title: () => t('Sicherheit'), tab: () => t('Einstellungen'), words: ['Erste Sperre', 'Ereignisse aufbewahren', 'Notbremse'], on: () => featureOn('securitycenter') },
  { page: 'server', sub: 'address', title: () => t('Server'), tab: () => t('Öffentliche Adresse'), words: ['Öffentliche Adresse', 'Öffentliche Adresse des Servers', 'Freigabelinks', 'Einladungen'], on: () => featureOn('publicurl') },
  { page: 'server', sub: 'updates', title: () => t('Server'), tab: () => t('Updates'), words: ['Updates und Datenänderungen', 'Sicherungen vor Datenänderungen', 'Version'], on: () => featureOn('serverupdates') },
  { page: 'server', sub: 'db', title: () => t('Server'), tab: () => t('Datenbanken'), words: ['Datenbankprüfung', 'Datenverzeichnis'] },
  { page: 'server', sub: 'log', title: () => t('Server'), tab: () => t('Protokoll'), words: ['Serverprotokoll', 'Warnungen', 'Fehler'] },
  { page: 'app-office', sub: 'settings', title: () => t('Office'), tab: () => t('Einstellungen'), words: ['Office', 'Office-Server', 'Collabora', 'ONLYOFFICE', 'Word', 'Excel', 'PowerPoint'], on: () => featureOn('office') },
  { page: 'app-emergency', sub: 'settings', title: () => t('Notfallzugang'), tab: () => t('Einstellungen'), words: ['Notfallzugang', 'Benutzer ohne Konto'], on: () => featureOn('emergency') },
  { page: 'app-gallery', sub: 'settings', title: () => t('Galerie'), tab: () => t('Einstellungen'), words: ['Galerie', 'Photo-Engine', 'Objektivprofile'], on: () => featureOn('lenslib') },
  { page: 'app-household', sub: 'settings', title: () => t('household|Haushalt'), tab: () => t('Einstellungen'), words: ['Haushalt', 'KI im Haushalt'], on: () => featureOn('household') && featureOn('hhaiadmin') },
]

/** Suchwörter eines Eintrags der Verwaltung */
export const adminWords = (e: AdminIndexEntry) => searchText([e.title(), ...(e.tab ? [e.tab()] : []), ...e.words])
