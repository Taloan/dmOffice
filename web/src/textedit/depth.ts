// Eigene Darstellung des Texteditors (Schalter textlook): Die Farben der abgesetzten Felder und Dialoge in global.css (Kennungen boxdepth und
// dialogdepth) richten sich nach dem Aussehen von dmOffice. Ist der Editor hell und dmOffice dunkel oder umgekehrt, gelten im Editor und in
// seinen Dialogen diese Werte. web/tests/texteditDepth.test.ts hält sie mit global.css gleich.
type Vars = Record<`--dm-${string}`, string>

/** Felder und Beschriftungen außerhalb von Dialogen */
export const FIELDS: { light: Vars; dark: Vars } = {
  light: { '--dm-cd-label': '#2e2f38', '--dm-ci': '#eceef3', '--dm-ci-border': '#c3c5d1', '--dm-ci-bottom': '#7c7f8e' },
  dark: { '--dm-cd-label': '#c9cbd6', '--dm-ci': '#1c1d23', '--dm-ci-border': '#55575f', '--dm-ci-bottom': '#8b8d99' },
}
/** Dialoge mit Titel */
export const DIALOGS: { light: Vars; dark: Vars } = {
  light: {
    '--dm-dlg': '#ffffff', '--dm-dlg-head': '#f1f2f6', '--dm-dlg-foot': '#e6e7ee', '--dm-dlg-line': '#d3d5de', '--dm-dlg-border': '#9fa2b1',
    '--dm-dlg-label': '#2e2f38', '--dm-in': '#e8e9f0', '--dm-in-focus': '#ffffff', '--dm-in-border': '#c3c5d1', '--dm-in-bottom': '#7c7f8e',
  },
  dark: {
    '--dm-dlg': '#34353f', '--dm-dlg-head': '#3c3d49', '--dm-dlg-foot': '#2a2b33', '--dm-dlg-line': '#4a4c58', '--dm-dlg-border': '#5a5c6a',
    '--dm-dlg-label': '#c9cbd6', '--dm-in': '#1c1d23', '--dm-in-focus': '#1c1d23', '--dm-in-border': '#62646f', '--dm-in-bottom': '#8b8d99',
  },
}
/** Klasse für den Rahmen des Editors; Fluent gibt sie an Dialoge weiter. global.css setzt die Werte am Dialog selbst und mit bis zu vier
 * Klassen, deshalb die wiederholte Klasse */
export const depthStyle = (k: 'light' | 'dark') => ({ ...FIELDS[k], '& .fui-DialogSurface.fui-DialogSurface.fui-DialogSurface.fui-DialogSurface': DIALOGS[k] })
