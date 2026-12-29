// Sprache der Oberflaeche je Benutzer (Einstellungen -> Allgemein -> Sprache und Zeit).
// Deutsch ist die Quelle: t('Löschen') gibt auf Englisch den Eintrag aus en/* zurueck,
// fehlt er, bleibt der deutsche Text stehen. Platzhalter: t('{n} Mails', { n: 3 }).
// Ein Sprachwechsel laedt die Seite neu - so muss nicht jede Stelle neu zeichnen.
import { currentPrefs } from '../prefs'
import { en } from './en'
import { servermessages } from './en/servermessages'
import { translateDetail, translateNumbers } from './detail'
import { translateServer } from './serverText'
import { featureOn } from '../api' // [feature:modgroups]
import { DOCS_DE, DOCS_EN } from './docsName' // [feature:modgroups]

export type Lang = 'de' | 'en'

function initial(): Lang {
  if (currentPrefs.language) return currentPrefs.language
  // Vor der Anmeldung: auf der Anmeldeseite gewaehlt, sonst Sprache des Browsers
  try { const l = localStorage.getItem('dmoffice.lang'); if (l === 'de' || l === 'en') return l } catch { /* egal */ }
  return navigator.language?.toLowerCase().startsWith('de') ? 'de' : 'en'
}

export const lang: Lang = initial()
document.documentElement.lang = lang

/** Fuer Intl/toLocaleString: "de-DE" oder "en-GB". */
export const locale = lang === 'en' ? 'en-GB' : 'de-DE'

/** Sprache vor der Anmeldung umschalten (Anmelde- und Einrichtungsseite); laedt neu. */
export function chooseLanguage(l: Lang) {
  try { localStorage.setItem('dmoffice.lang', l) } catch { /* egal */ }
  location.reload()
}

/**
 * Text in der eingestellten Sprache. Mehrdeutiges bekommt einen Kontext vor „|“ (etwa „password|Wiederholen“ = Passwort
 * wiederholen, nicht Vorgang): Deutsch zeigt nur den Text dahinter, Englisch nimmt die Übersetzung mit Kontext, sonst die ohne.
 */
// [feature:modgroups]
/** Kennung modgroups: Das DMS heißt „Dokumente“. Beim ersten Laden ist api.ts unter Umständen noch nicht ausgewertet. */
const docsOn = () => { try { return featureOn('modgroups') } catch { return false } }
// [/feature:modgroups]

export function t(de: string, vars?: Record<string, string | number>): string {
  const bar = /^[a-z]+\|/.exec(de)
  const plain = bar ? de.slice(bar[0].length) : de
  // [feature:modgroups]
  const docs = docsOn() ? (lang === 'en' ? DOCS_EN : DOCS_DE)[plain] : undefined
  let s = docs ?? (lang === 'en' ? en[de] ?? en[plain] ?? plain : plain)
  // [feature:modgroups:else]
  // let s = lang === 'en' ? en[de] ?? en[plain] ?? plain : plain
  // [/feature:modgroups]
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v))
  return s
}

/** Fehlermeldungen vom Server sind deutsch - bekannte uebersetzen, wechselnde Teile (Namen, Zahlen) bleiben: siehe serverText.ts. */
export function tError(message: string): string {
  // Ein Teil der Oberfläche ließ sich nicht nachladen (Chrome, Firefox, Safari): Der Browser meldet das nur auf Englisch und mit Adresse
  if (/dynamically imported module|Importing a module script failed/i.test(message)) message = 'Der Server ist nicht erreichbar.'
  // [feature:modgroups]
  const docs = docsOn() ? (lang === 'en' ? DOCS_EN : DOCS_DE)[message] : undefined
  if (docs) return docs
  // [/feature:modgroups]
  if (lang === 'de') return message
  if (en[message]) return en[message]
  // Mit wechselnder Zahl: "das Kontingent von 500 MB ist ausgeschöpft"
  const numbered = translateNumbers(message, en)
  if (numbered != null) return numbered
  return translateServer(message, en, servermessages)
}

const details = new Map<string, string>()

/** Angaben vom Server in der Aktivität („3 Ordner, 1.234 Fotos und Videos“): Zahlen und Teile einzeln, siehe detail.ts. */
export function tDetail(text: string): string {
  if (lang === 'de' || !text) return text
  let s = details.get(text)
  if (s == null) {
    s = translateDetail(text, en)
    if (details.size > 500) details.clear()
    details.set(text, s)
  }
  return s
}
