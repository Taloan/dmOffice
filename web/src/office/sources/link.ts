// Verweis einer Zelle auf ihr Original (Feld l einer Zelle): Adresse und Prüfung. Ohne Oberfläche.
import type { Link } from '../table.ts'

/** Arten: dms, dms-vault, inventory, household, recurring, finance, finance-doc, event, task, contact, plugin:<Schlüssel>. user trägt das Konto, dem das
 * Original gehört, wenn Kennungen nur dort gelten (Dokumente, persönliche Finanzen): Für andere Benutzer wäre dieselbe Nummer ein fremdes Original. */
export const foreign = (l: Link, me: string) => !!l.user && l.user !== me

/** Jetzt übernommener Stand: Der Wert bleibt, der Verweis führt zum Original. */
export const fixedLink = (k: string, id: string | number, name?: string, user?: string): Link =>
  ({ k, id: String(id), mode: 'fixed', at: new Date().toISOString(), ...(user ? { user } : {}), ...(name ? { name: name.slice(0, 200) } : {}) })

/** Termin: Kennung und Tag, weil eine Serie viele Termine mit derselben Kennung hat */
export const eventId = (uri: string, day: string) => `${encodeURIComponent(uri)}/${day}`

const NUM = /^\d{1,18}$/
/** Mit encodeURIComponent geschriebene Kennung aus Kalender und Kontakten */
const URI = /^(?!\.{1,2}$)(?:[A-Za-z0-9\-_.!~*'()]|%[0-9A-Fa-f]{2}){1,600}$/
const parts = (id: string) => id.split('/')

/** Adresse, unter der dmOffice das Original zeigt; null bei unbekannter Art oder unbrauchbarer Kennung (der Verweis kommt aus einer Datei). */
export function linkHash(l: Pick<Link, 'k' | 'id'>): string | null {
  const p = parts(String(l.id))
  const nums = (n: number) => p.length === n && p.every(x => NUM.test(x))
  switch (l.k) {
    case 'dms': return nums(1) ? `#/dms/doc/${p[0]}` : null
    case 'dms-vault': return nums(1) ? `#/dms/doc/${p[0]}/tresor` : null
    // Haushalt/Gegenstand, für ein Exemplar /Exemplar, für einen aktuellen Wert /price oder /value
    case 'inventory': return p.length >= 2 && p.length <= 4 && p.slice(0, 3).every(x => NUM.test(x)) && (p.length < 4 || /^(price|value)$/.test(p[3])) ? `#/household/inventory/${p[0]}/${p[1]}` : null
    case 'household': return nums(2) ? `#/household/entry/${p[0]}/${p[1]}` : null
    case 'recurring': return nums(2) ? `#/household/recurring/${p[0]}/${p[1]}` : null
    // Buch/Art/Jahr/Eintrag
    case 'finance': return p.length === 4 && /^(own|server)$/.test(p[0]) && /^(income|expense)$/.test(p[1]) && NUM.test(p[2]) && NUM.test(p[3]) ? `#/finance/${p[1]}/${p[2]}/${p[3]}` : null
    case 'finance-doc': return p.length === 3 && /^(own|server)$/.test(p[0]) && /^(offer|order|invoice)$/.test(p[1]) && NUM.test(p[2]) ? `#/finance/${p[1]}/${p[2]}` : null
    case 'event': return p.length === 2 && URI.test(p[0]) && /^\d{4}-\d{2}-\d{2}$/.test(p[1]) ? `#/calendar/event/${p[0]}/${p[1]}` : null
    case 'task': return p.length === 1 && URI.test(p[0]) ? `#/tasks/open/${p[0]}` : null
    // Geteilte Adressbücher haben negative Kennungen
    case 'contact': return p.length === 2 && /^-?\d{1,18}$/.test(p[0]) && URI.test(p[1]) ? `#/contacts/open/${p[0]}/${p[1]}` : null
  }
  const plugin = /^plugin:([a-z0-9-]{1,40})$/.exec(l.k)
  return plugin && p.length <= 4 && p.every(x => /^[a-z0-9-]{1,40}$/i.test(x)) ? `#/${plugin[1]}/${p.join('/')}` : null
}
