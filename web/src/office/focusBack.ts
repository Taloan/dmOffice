/** Klick auf eine freie Fläche neben dem Raster (Kopfzeile, Statuszeile): Der Fokus liegt danach auf dem Editor selbst (tabIndex an seinem Rahmen), nicht auf der Seite, und geht zurück ins Raster.
 *  Markierter Text behält ihn, sonst wäre die Markierung vor dem Kopieren weg; die Kürzel mit Strg gelten auch dann. */
export function focusBack(at: Element, focusGrid: () => void): void {
  const root = at.closest('[data-table-editor]')
  if (root && document.activeElement === root && !String(document.getSelection() ?? '')) focusGrid()
}
