// Pfade der verschlüsselten Bereiche der Dateiansicht. Reine Regeln ohne Oberfläche: auch für Stellen, die nur speichern, und für Tests.

/** Der Tresor in der Dateiansicht: Pfad „tresor:“, darunter „tresor:/Ordner/Datei“ (docs/tresor-cryptomator-konzept.md, Stufe 3a). */
export const TRESOR = 'tresor:'
export const isTresor = (p?: string | null) => !!p && p.startsWith(TRESOR)
/** Eigener Cryptomator-Tresor, entsperrt: „cmv:/Ordner/Tresor/…“ (Stufe 3b). */
export const CMV = 'cmv:'
export const isCmv = (p?: string | null) => !!p && p.startsWith(CMV)
/** Verschlüsselt abgelegt (System-Tresor oder eigener Cryptomator-Tresor): kein Teilen, keine Favoriten, keine Suche, kein Papierkorb. */
export const isEncrypted = (p?: string | null) => isTresor(p) || isCmv(p)

