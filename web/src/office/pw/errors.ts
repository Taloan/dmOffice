// Fehler beim Entschlüsseln und Verschlüsseln von Office-Dateien
export type PwCode = 'wrong' | 'unsupported' | 'broken' | 'tooBig'
export class PwError extends Error {
  readonly code: PwCode
  constructor(code: PwCode) { super('pw:' + code); this.code = code }
}
