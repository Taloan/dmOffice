type StoreName = 'localStorage' | 'sessionStorage'
const STORES = ['localStorage', 'sessionStorage'] as const

/** Was ein Benutzer im Browser hinterlässt (Einstellungen, zuletzt geöffnete Ordner, Korb, Entwürfe, wartende
 *  Chat-Nachrichten, Umschlag-Schlüssel), damit der nächste am selben Rechner es nicht vorfindet.
 *  Bleibt: „Gerät merken“ des Tresors - das hat der Benutzer für dieses Gerät ausdrücklich gewählt - und was
 *  `keep` zusätzlich nennt. */
export function forgetLocalData(keep: (key: string) => boolean = () => false, stores: readonly StoreName[] = STORES) {
  forgetCopied()
  for (const name of stores) {
    try {
      const store = window[name]
      for (const k of Object.keys(store)) if (!k.startsWith('dm.tresor.device.') && !keep(k)) store.removeItem(k)
    } catch { /* privater Modus */ }
  }
}

/** Kopierte Kommentare, die ein Tab im Arbeitsspeicher für die anderen bereithält (office/clipShare.ts), in allen Tabs vergessen */
export function forgetCopied() {
  try { const c = new BroadcastChannel('dmoffice-clip'); c.postMessage({ t: 'forget' }); c.close() } catch { /* ohne BroadcastChannel */ }
}

/** Ohne Anmeldung bleiben nur Sprache und Hell/Dunkel der Anmeldeseite. */
export const loginScreenKeys = (k: string) => k === 'dmoffice.lang' || k === 'dmoffice.theme'

const USER = 'dmoffice.user'
/**
 * Angemeldeten Benutzer merken. War in diesem Browser oder Tab zuletzt ein anderer angemeldet, ohne sich abzumelden (Sitzung
 * abgelaufen), fallen dessen Daten weg, und die Oberfläche lädt neu, weil sie noch alte Werte im Arbeitsspeicher hat.
 * 'browser': Der Benutzer des Browsers hat gewechselt. 'tab': Nur dieser Tab stammt noch vom vorigen; was für den ganzen
 * Browser gilt, gehört schon dem jetzigen.
 */
export function rememberUser(id: string): 'browser' | 'tab' | false {
  let other: 'browser' | 'tab' | false = false
  // Je Speicher für sich: Ein zweiter Tab räumt nur seinen eigenen auf, nicht die Daten des neuen Benutzers
  for (const name of STORES) {
    try {
      const last = window[name].getItem(USER)
      if (last === id) continue
      if (last !== null) { forgetLocalData(loginScreenKeys, [name]); other ||= name === 'localStorage' ? 'browser' : 'tab' }
      window[name].setItem(USER, id)
    } catch { /* privater Modus */ }
  }
  return other
}
