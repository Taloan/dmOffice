// Verhalten aller Dialoge an einer Stelle, statt in jedem der vielen Dialoge einzeln:
// - Zurück im Browser oder auf dem Gerät schließt den obersten Dialog (wie Esc) und lässt die Seite dahinter stehen.
// - Der Fokus geht nach dem Schließen zurück auf das Element, das den Dialog geöffnet hat.
// Dazu die englischen Vorgaben von Fluent an Auswahlfeldern, die Hilfsprogramme vorlesen, in der Sprache der Oberfläche.
import { t } from '../i18n'

const SURFACE = '.fui-DialogSurface'

const defaultLabels: [string, () => string][] = [
  ['.fui-Dropdown__clearButton[aria-label="Clear selection"], .fui-Combobox__clearIcon[aria-label="Clear selection"]', () => t('Auswahl leeren')],
  ['.fui-Dropdown__expandIcon[aria-label="Open"], .fui-Combobox__expandIcon[aria-label="Open"]', () => t('Liste öffnen')],
  ['.fui-Dropdown__expandIcon[aria-label="Close"], .fui-Combobox__expandIcon[aria-label="Close"]', () => t('Liste schließen')],
]
const nameControls = () => {
  for (const [selector, text] of defaultLabels) document.querySelectorAll(selector).forEach(el => el.setAttribute('aria-label', text()))
  // Hat das Feld einen Namen, hängt Fluent ihn an: „Open Von“
  document.querySelectorAll('.fui-Dropdown__expandIcon[aria-label^="Open "], .fui-Combobox__expandIcon[aria-label^="Open "]').forEach(el => {
    const label = el.getAttribute('aria-label')!, open = t('Liste öffnen')
    if (!label.startsWith(open)) el.setAttribute('aria-label', `${open}: ${label.slice(5)}`)
  })
}

const topDialog = () => { const all = document.querySelectorAll<HTMLElement>(SURFACE); return all.length ? all[all.length - 1] : null }
const pressEscape = (el: Element) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
const typingIn = (el: Element | null) => !!el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || (el as HTMLElement).isContentEditable)

let installed = false

export function installDialogBehaviour() {
  if (installed) return
  installed = true

  // ---------------- Fokus ----------------
  const openers = new Map<HTMLElement, HTMLElement>()
  let lastFocus: HTMLElement | null = null
  document.addEventListener('focusin', e => {
    const target = e.target as HTMLElement
    const surface = target.closest?.<HTMLElement>(SURFACE)
    if (surface && !openers.has(surface)) {
      const from = (e.relatedTarget as HTMLElement | null) ?? lastFocus
      if (from && !surface.contains(from)) openers.set(surface, from)
    }
    lastFocus = target
  }, true)
  // Ein Knopf im Dialog, der beim Speichern gesperrt wird, verliert den Fokus an die Seite. Bleibt der Dialog offen (Fehlermeldung),
  // gingen Esc und Tab an ihm vorbei: Dann zurück in den Dialog, Esc gleich an ihn.
  window.addEventListener('keydown', e => {
    if (!e.isTrusted || (e.target !== document.body && e.target !== document.documentElement)) return
    const top = topDialog()
    if (!top) return
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); pressEscape(top); return }
    const back = lastFocus && top.contains(lastFocus) && !(lastFocus as HTMLButtonElement).disabled ? lastFocus
      : top.querySelector<HTMLElement>('input:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex="0"]')
    if (e.key === 'Tab' && back) { e.preventDefault(); e.stopImmediatePropagation(); back.focus() }
  }, true)
  const returnFocus = () => {
    for (const [surface, opener] of [...openers]) {
      if (surface.isConnected) continue
      openers.delete(surface)
      // Nach dem eigenen Rückweg von Fluent, der sonst beim letzten Popover-Auslöser der Seite landet
      window.setTimeout(() => {
        const top = topDialog()
        if (!opener.isConnected || !opener.getClientRects().length || (top && !top.contains(opener)) || typingIn(document.activeElement)) return
        opener.focus()
      }, 60)
    }
  }

  // ---------------- Zurück ----------------
  // Ein Verlaufseintrag, solange mindestens ein Dialog offen ist. Abgebaut wird verzögert: folgt gleich der nächste Dialog
  // (Rückfrage, dann Eingabe), bleibt der Eintrag stehen, sonst träfe das Zurück den neuen Dialog.
  let mine: number | null = null
  let mineAt = ''
  let leaving: number | undefined
  // Das eigene Zurück wirkt erst kurz nach dem Aufruf. Wechselt die Seite genau dazwischen die Adresse (Ordner umbenannt: die Liste
  // zeigt ihn unter dem neuen Namen), nähme es diese neue Adresse wieder zurück. Dann wird sie gleich wieder eingetragen, und die
  // Seite erfährt davon nichts.
  let stepping: string | null = null
  window.addEventListener('hashchange', e => {
    if (stepping == null || e.newURL !== stepping || e.oldURL === stepping) return
    stepping = null
    e.stopImmediatePropagation()
    history.pushState(null, '', e.oldURL)
  }, true)
  const sync = () => {
    returnFocus()
    nameControls()
    if (topDialog()) {
      window.clearTimeout(leaving); leaving = undefined
      if (mine == null) {
        mine = (Number(history.state?.dmBack) || 0) + 1
        mineAt = location.href
        history.pushState({ dmBack: mine }, '')
      }
    } else if (mine != null && leaving == null) {
      leaving = window.setTimeout(() => {
        leaving = undefined
        if (topDialog() || mine == null) return
        const depth = mine
        mine = null
        if (history.state?.dmBack === depth) { stepping = location.href; history.back() }
      }, 80)
    }
  }
  let queued = false
  new MutationObserver(() => {
    if (queued) return
    queued = true
    queueMicrotask(() => { queued = false; sync() })
  }).observe(document.body, { childList: true, subtree: true })

  window.addEventListener('popstate', () => {
    if (stepping) window.setTimeout(() => { stepping = null }, 50)
    if (mine == null || (Number(history.state?.dmBack) || 0) >= mine) return
    mine = null
    // Eine neue Adresse aus dem Dialog heraus (Link darin) ist kein Zurück: der Eintrag darunter hat dieselbe Adresse
    if (location.href !== mineAt) return
    const top = topDialog()
    if (!top) return
    // Wie Esc: Rückfragen des Dialogs gelten weiter; bleibt er offen, kommt der Eintrag zurück
    pressEscape(top)
    window.setTimeout(sync, 120)
  })
}
