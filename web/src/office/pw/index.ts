// Passwortgeschützte Office-Dateien: erkennen, öffnen (entschlüsseln) und beim Speichern wieder schützen.
// Das Passwort bleibt im Speicher des Browsers; an den Server gehen nur verschlüsselte Bytes.
import { isEncryptedPackage } from './ooxml.ts'
import { odfEncrypted } from './odfCrypt.ts' // [feature:odf]
import { PwError } from './errors.ts'

export { PwError, type PwCode } from './errors.ts'
export type Protection = 'ooxml' | 'odf'

/** Welche Art Schutz hat die Datei? null: keiner (oder nicht erkennbar) */
export async function protection(d: Uint8Array): Promise<Protection | null> {
  if (d[0] === 0xD0 && d[1] === 0xCF) return isEncryptedPackage(d) ? 'ooxml' : null
  if (d[0] === 0x50 && d[1] === 0x4B && await odfEncrypted(d)) return 'odf' // [feature:odf]
  return null
}

/** Datei ohne Schutz; wirft PwError ('wrong': falsches Passwort, 'unsupported': Verfahren nicht unterstützt) */
export async function unprotect(d: Uint8Array, prot: Protection, password: string): Promise<Uint8Array> {
  if (prot === 'ooxml') return (await import('./ooxml.ts')).decryptOoxml(d, password)
  // [feature:odf]
  return (await import('./odfCrypt.ts')).decryptOdf(d, password)
  // [feature:odf:else]
  // throw new PwError('unsupported')
  // [/feature:odf]
}

/** Datei (docx, xlsx, pptx, odt, ods) mit Passwort schützen */
export async function protect(name: string, d: Uint8Array, password: string): Promise<Uint8Array> {
  if (/\.(docx|xlsx|pptx)$/i.test(name)) return (await import('./ooxml.ts')).encryptOoxml(d, password)
  if (/\.(odt|ods)$/i.test(name)) return (await import('./odfCrypt.ts')).encryptOdf(d, password) // [feature:odf]
  throw new PwError('unsupported')
}

/** Der Benutzer hat die Passwortabfrage abgebrochen */
export class PwCancelled extends Error { constructor() { super('password:cancelled') } }

/** Öffnet eine geschützte Datei: fragt (wiederholt) über ask nach dem Passwort, bis es passt oder abgebrochen wird; known wird zuerst versucht */
export async function unlock(d: Uint8Array, ask: (wrong: boolean) => Promise<string | null>, known?: string): Promise<{ data: Uint8Array; password?: string }> {
  const prot = await protection(d)
  if (!prot) return { data: d }
  let pw = known, wrong = false
  for (;;) {
    if (pw === undefined) { const a = await ask(wrong); if (a === null) throw new PwCancelled(); pw = a }
    try { return { data: await unprotect(d, prot, pw), password: pw } } catch (e) {
      if (!(e instanceof PwError && e.code === 'wrong')) throw e
      pw = undefined; wrong = true
    }
  }
}
