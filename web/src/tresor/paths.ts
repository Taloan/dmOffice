// Pfade der verschlüsselten Bereiche der Dateiansicht. Reine Regeln ohne Oberfläche: auch für Stellen, die nur speichern, und für Tests.

/** Der Tresor in der Dateiansicht: Pfad „tresor:“, darunter „tresor:/Ordner/Datei“ (docs/tresor-cryptomator-konzept.md, Stufe 3a). */
export const TRESOR = 'tresor:'
export const isTresor = (p?: string | null) => !!p && p.startsWith(TRESOR)
/** Eigener Cryptomator-Tresor, entsperrt: „cmv:/Ordner/Tresor/…“ (Stufe 3b). */
export const CMV = 'cmv:'
export const isCmv = (p?: string | null) => !!p && p.startsWith(CMV)
/** Verschlüsselt abgelegt (System-Tresor oder eigener Cryptomator-Tresor): kein Teilen, keine Favoriten, keine Suche, kein Papierkorb. */
export const isEncrypted = (p?: string | null) => isTresor(p) || isCmv(p)

// [feature:pdfconvert]
/** Herkunft der Teile einer neuen Datei: Pfade der Ablage; ohne Pfad stammt der Teil vom Gerät */
export type Sources = readonly (string | null | undefined)[] | null | undefined
/** Stammt mindestens ein Teil aus einem verschlüsselten Bereich? */
export const sealedSources = (from: Sources) => !!from?.some(isEncrypted)
/** Eine Datei mit Inhalt aus einem verschlüsselten Bereich darf nur in einen verschlüsselten Ordner; welcher Tresor es ist, spielt keine Rolle */
export const targetAllowed = (from: Sources, dir: string | null | undefined) => !sealedSources(from) || isEncrypted(dir)
/** Liegt ein Pfad in dem eigenen Cryptomator-Tresor mit dieser Wurzel („Ordner/Tresor“, in einem externen Ordner „x:Kennung/Pfad“)? Ein Ordner daneben, dessen Name gleich anfängt, zählt nicht */
export const inCmvRoot = (root: string) => (p?: string | null) => !!p && (p === CMV + '/' + root || p.startsWith(CMV + '/' + root + '/'))
/** Antwort 423 { locked: "vault" }: Der Server hat einen eigenen Cryptomator-Tresor gesperrt, etwa nach der Zeit ohne Nutzung */
export const vaultLocked = (e: unknown) => { const x = e as { status?: unknown; data?: { locked?: unknown } | null } | null; return x?.status === 423 && x.data?.locked === 'vault' }
/** Das Ziel liegt außerhalb des Tresors, der Inhalt stammt aus ihm: Es wird nichts gespeichert */
export class SealedTargetError extends Error {
  constructor() { super('sealed_target'); this.name = 'SealedTargetError' }
}
// [/feature:pdfconvert]
