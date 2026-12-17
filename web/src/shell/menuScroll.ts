// Lange Menüs behalten ihre Scrollposition. Fluent richtet ein Menü bei jedem Scrollen neu aus, auch beim Scrollen im Menü selbst, und hebt
// dafür kurz dessen Höhe auf: Es passt dann ganz ins Fenster, und der Browser setzt die Scrollposition auf den Anfang.
const END = 'fui-positioningend'
const tops = new WeakMap<Element, number>()
const menu = (e: Event) => e.target instanceof HTMLElement && e.target.classList.contains('fui-MenuPopover') ? e.target : null

/** Einmal beim Start, für alle Menüs. */
export function keepMenuScroll(w: Window = window) {
  // Vor den Empfängern am Menü selbst: Scrollen im Menü ändert nichts an seinem Platz
  w.addEventListener('scroll', e => { const m = menu(e); if (m) { tops.set(m, m.scrollTop); e.stopPropagation() } }, { capture: true, passive: true })
  // Neu ausgerichtet aus anderem Grund (Fenstergröße, Seite dahinter neu gezeichnet)
  w.addEventListener(END, e => { const m = menu(e), top = m && tops.get(m); if (m && top && m.scrollTop !== top) m.scrollTop = top }, { capture: true })
}
