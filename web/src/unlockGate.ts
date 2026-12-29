/**
 * Darf eine Antwort „Tresor gesperrt“ den Dialog zum Entsperren öffnen? Nur, wenn gerade jemand etwas getan hat: Abrufe im Hintergrund
 * (Zähler, Listen im Takt, ausgeblendete Bereiche) blieben sonst bei jedem Versuch mit einem Dialog über der Arbeit stehen.
 */
const RECENT = 3000
export class UnlockGate {
  private at: number
  constructor(now: number) { this.at = now }
  /** Klick, Taste oder Wechsel der Seite */
  touch(now: number) { this.at = now }
  /** Dialog abgebrochen: Der Klick auf „Abbrechen“ zählt nicht als neuer Wunsch */
  dismissed() { this.at = -Infinity }
  /** Schreibendes fragt immer, sonst ginge eine Eingabe verloren. sent: Beginn der Anfrage */
  allows(method: string, sent: number) { return !/^(GET|HEAD)$/i.test(method) || sent - this.at < RECENT }
}
