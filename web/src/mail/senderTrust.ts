// Welches Symbol steht vor dem Absender? Die Absenderadresse allein lässt sich fälschen: „signed“ nur bei geprüfter Signatur.

/** partial, unknown, problem: Signatur nur über einen Teil, mit unbekanntem Schlüssel, ungültig oder nicht passend */
export type SenderTrust = 'signed' | 'confirmed' | 'unconfirmed' | 'partial' | 'unknown' | 'problem'
interface Key { fingerprint: string; emails: string[]; confirmed: boolean; source: string; usable: boolean }

export function senderTrust<K extends Key>({ from, junk, suspicious, signed, sig, keys }: {
  from?: string | null; junk: boolean; suspicious: boolean
  /** Die Mail trägt eine Signatur; sig: deren Ergebnis, null solange es fehlt */
  signed: boolean; sig: { state: string; fingerprint?: string | null; partial?: boolean } | null; keys: K[]
}): { trust: SenderTrust; key?: K } | null {
  const address = from?.trim().toLowerCase()
  if (!address) return null
  const mine = keys.filter(k => k.emails.some(e => e.toLowerCase() === address))
  if (sig?.state === 'valid') {
    if (sig.partial) return { trust: 'partial' }
    const key = mine.find(k => k.fingerprint.toUpperCase() === sig.fingerprint?.toUpperCase())
    if (key) return { trust: 'signed', key }
  }
  if (signed && sig?.state === 'unknown') return { trust: 'unknown' }
  if (signed && sig && !['valid', 'unconfirmed'].includes(sig.state)) return { trust: 'problem' }
  // Der Schlüssel allein belegt den Absender nicht: kein Symbol bei Junk und Verdacht
  if (junk || suspicious) return null
  // Eigene Adresse ohne Signatur: kein Symbol, gefälschte Mails „von mir selbst“ sind häufig
  const usable = mine.filter(k => k.usable && k.source !== 'own')
  // Mit einem anderen, unbestätigten Schlüssel signiert: diesen zeigen
  const signer = sig?.state === 'unconfirmed' ? usable.find(k => k.fingerprint.toUpperCase() === sig.fingerprint?.toUpperCase()) : undefined
  if (signer && !signer.confirmed) return { trust: 'unconfirmed', key: signer }
  const confirmed = usable.find(k => k.confirmed)
  if (confirmed) return { trust: 'confirmed', key: confirmed }
  return usable[0] ? { trust: 'unconfirmed', key: usable[0] } : null
}
