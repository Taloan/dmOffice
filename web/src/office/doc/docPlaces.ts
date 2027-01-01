// [feature:officeribbon]
// Welcher Befehl des Dokuments an welchem Platz von ../ribbon/layout.ts steht. Die Befehle selbst stehen nur in DmDocEditor.tsx (groups); hier wird
// aus den fertigen Gruppen jeder einzelne herausgesucht. Ohne Browser, damit web/tests/docRibbon.test.ts prüfen kann, dass jeder einen Platz hat.
import type { ReactNode } from 'react'
import { RIBBON_KEYS } from '../words.ts'
export { commandsIn, type Note } from '../ribbon/commandsIn.ts'

/** Beschriftung (deutscher Schlüssel für t()) → Platz. Ein neuer Befehl braucht hier eine Zeile und, wenn es den Platz noch nicht gibt, einen Eintrag in LAYOUT.doc. */
export const PLACES: Record<string, string> = {
  'Einfügen': 'paste', 'Ausschneiden': 'cut', 'Kopieren': 'copy', 'Formatierung entfernen': 'clear',
  'Schriftart': 'font', 'Schriftgröße': 'size', 'Schrift vergrößern': 'grow', 'Schrift verkleinern': 'shrink', 'Fett': 'bold', 'Kursiv': 'italic', 'Unterstrichen': 'underline', 'Durchgestrichen': 'strike',
  'Hochgestellt': 'sup', 'Tiefgestellt': 'sub', 'Schriftfarbe': 'color', 'Text hervorheben': 'marker',
  'Linksbündig': 'left', 'Zentriert': 'center', 'Rechtsbündig': 'right', 'Blocksatz': 'justify',
  'Aufzählung': 'bullets', 'Nummerierung': 'numbers', 'Checkliste': 'checks', 'Mehrstufig 1.1.1': 'levels', 'Einzug verkleinern': 'outdent', 'Einzug vergrößern': 'indent', 'Zeilenabstand': 'spacing', 'para|Absatz': 'paragraph',
  'Formatvorlage': 'styles', 'Suchen': 'find',
  'Bild': 'picture',
  'doc|Tabelle': 'table', 'Rechnende Tabelle': 'calc', 'Wert aus Tabelle': 'calcValue', 'Diagramm': 'chart', 'SmartArt': 'smartart', 'Link': 'link', 'Feld': 'field', 'Trennlinie': 'rule',
  'Seite einrichten': 'pageSetup', 'Kopf- und Fußzeile': 'headFoot', 'Seitenumbruch': 'pageBreak',
  'Inhaltsverzeichnis': 'toc', 'Verzeichnis aktualisieren': 'toc', 'Überschriften nummerieren': 'headNumbers', 'Fußnote': 'footnote',
  'Kommentare': 'comments', 'Änderungen nachverfolgen': 'track', 'Änderung annehmen': 'accept', 'Änderung ablehnen': 'reject', 'Vorige Änderung': 'prevChange', 'Nächste Änderung': 'nextChange', 'Änderungen': 'changes',
}
/** Gruppen, die ein einziger Baustein sind; band: die Befehle der Kopf- und Fußzeile, solange eine bearbeitet wird */
export const WHOLE: Record<string, string> = { styles: 'styles', table: 'tableTools', band: 'bandTools' }
/** Gruppen zur Auswahl, deren Befehle docRibbon.tsx einzeln an ihre Plätze stellt: Textfeld und frei liegendes Bild */
export const APART = ['shape']
/** Bausteine des Editors, die mehrere Befehle zeichnen und als Ganzes an einen Platz kommen: Name des Bausteins → Platz. Aufzählung und Nummerierung mit ihrer Auswahl stehen so in „Absatz“. */
export const ELEMENTS: Record<string, string> = {
}
/** Nicht in den Reitern: steht in der Kopfzeile unter „Speichern als“ */
export const ELSEWHERE = ['Drucken']
/** Die gemeinsamen Tasten (../words.ts) und eigene aus commands.ts, in der Schreibweise deutscher Tastaturen */
export const KEYS: Record<string, string> = {
  ...RIBBON_KEYS, clear: 'Strg+Leertaste', grow: 'Strg+>', shrink: 'Strg+<', numbers: 'Strg+Umschalt+7', bullets: 'Strg+Umschalt+8', checks: 'Strg+Umschalt+9',
}

/** Nur die Gruppen, die das Dokument gerade zeigt, in deren Folge: Was dort fehlt, etwa die Nachverfolgung in einer Datei, die sie nicht aufnimmt, hat auch in den Reitern keinen Platz */
export const shownIn = (order: readonly string[], groups: Record<string, ReactNode>): Record<string, ReactNode> => Object.fromEntries(order.map(k => [k, groups[k]]))

/**
 * Die nächsten Werte für Verkleinern, Vergrößern und Einpassen; null: Es änderte sich nichts.
 * Auf dem Handy (phone) ist die Seite höchstens so breit wie der Bildschirm. Gerechnet wird mit der sichtbaren Größe, damit jeder Schritt zu sehen ist.
 */
export function zoomSteps({ zoom, fit, paged, phone }: { zoom: number; fit: number; paged: boolean; phone: boolean }): { out: number | null; in: number | null; fit: number | null } {
  const most = phone && paged ? fit : 2, shown = Math.min(zoom, most), more = shown < most
  return { out: shown > 0.5 ? shown - 0.1 : null, in: more ? shown + 0.1 : null, fit: !paged || phone && !more ? null : (phone ? Math.ceil : Math.floor)(fit * 10) / 10 }
}

/** Liste der Kommentare öffnen und in ihr Eingabefeld: Wer nach „Kommentar“ losschreibt, ersetzt sonst den markierten Text. Ist nichts markiert, ist das Feld gesperrt und die Schreibmarke bleibt im Text. */
export function intoComment(open: () => void, root: Pick<ParentNode, 'querySelector'>): void {
  open()
  const field = root.querySelector<HTMLTextAreaElement>('[data-comments] textarea')
  if (field && !field.disabled) field.focus()
}
// [/feature:officeribbon]
