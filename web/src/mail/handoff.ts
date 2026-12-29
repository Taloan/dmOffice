import type { ComposeInit } from './Compose'

/**
 * Entwurf aus einem anderen Bereich (Belege aus Finanzen mit PDF und Anhängen): wird hier abgelegt, der Mailbereich öffnet ihn beim
 * nächsten Anzeigen im Fenster „Neue E-Mail“. Dateien gehen nicht über sessionStorage, daher im Speicher dieser Seite.
 */
let pending: ComposeInit | null = null
let pendingAt = 0
/** Ein abgelegter Entwurf, den niemand abholt (etwa ein E-Mail-Link ohne Mailkonto), verfällt, statt später ungefragt aufzugehen. */
const KEEP_MS = 30 * 60_000

export const COMPOSE_EVENT = 'dmoffice:compose'

/** Entwurf ablegen, ohne den Bereich zu wechseln: Er öffnet sich, sobald der Mailbereich das nächste Mal angezeigt wird. */
export function holdCompose(init: ComposeInit) {
  pending = init
  pendingAt = Date.now()
}

export function handOverCompose(init: ComposeInit) {
  holdCompose(init)
  // Schon im Mailbereich (etwa ein E-Mail-Link beim Start): kein hashchange - der Mailbereich hört auf das Ereignis
  if (location.hash.startsWith('#/mail')) window.dispatchEvent(new Event(COMPOSE_EVENT))
  else location.hash = '#/mail'
}

export function takeCompose(): ComposeInit | null {
  const p = pending
  pending = null
  return p && Date.now() - pendingAt < KEEP_MS ? p : null
}
