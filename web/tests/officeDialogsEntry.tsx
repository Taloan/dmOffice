// Dialoge der Office-Editoren außerhalb des Browsers zeichnen: Einstieg für das Bündel, das tests/officeDialogs.test.ts baut
import { FluentProvider, webLightTheme } from '@fluentui/react-components'
import { act, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { EditorState } from 'prosemirror-state'
import { schema } from '../src/office/doc/schema.ts'
import { FigureDialog } from '../src/office/doc/FigureDialog' // [feature:docchart]
// [feature:officeribbon]
import { Calculator24Regular, Image24Regular } from '@fluentui/react-icons'
import { type DocBar, describe, docRibbon } from '../src/office/doc/docRibbon'
import { useParts } from '../src/office/doc/parts'
import { useTones } from '../src/office/tones.ts'
// [/feature:officeribbon]
import { SetPasswordDialog, usePasswordAsk } from '../src/office/pw/PasswordDialog' // [feature:officepw]

export { act }
async function show(host: HTMLElement, x: ReactElement) {
  const root = createRoot(host)
  await act(async () => { root.render(<FluentProvider theme={webLightTheme}>{x}</FluentProvider>) })
  return () => act(async () => { root.unmount() })
}
// [feature:officepw]
export const openPassword = (host: HTMLElement, current: string | undefined, said: (x: string | null) => void) => show(host, <SetPasswordDialog current={current} onDone={said} onClose={() => said('zu')} />)
function Asking({ said }: { said: (x: string | null) => void }) { const { ask, dialog } = usePasswordAsk('Brief.docx'), once = useRef(false); useEffect(() => { if (!once.current) { once.current = true; void ask(false).then(said) } }); return <>{dialog}</> }
export const openAsk = (host: HTMLElement, said: (x: string | null) => void) => show(host, <Asking said={said} />)
// [/feature:officepw]
import { useEffect, useRef, useState } from 'react'
const blank = () => EditorState.create({ schema })
// [feature:docchart]
export const openFigure = (host: HTMLElement, said: (x: unknown) => void) => show(host, <FigureDialog kind="chart" start={null} doc={blank().doc} onOk={said} onClose={() => said('zu')} />)
// [/feature:docchart]
// [feature:officeribbon]
/** Reiter „Einfügen“ des Dokuments mit zwei Befehlen; calc: Es gibt eine rechnende Tabelle */
function DocInsert({ calc, said, picture }: { calc: boolean; said: (x: string) => void; picture: DocBar['picture'] }) {
  const tone = useTones(), p = describe(useParts(tone)), none = () => { }
  const groups = { insert: <>{p.big('Bild', Image24Regular, 'insert', () => said('Gerät'))}{p.big('Wert aus Tabelle', Calculator24Regular, 'calc', () => said('Wert'), { off: !calc })}</> }
  return docRibbon({ groups, p, tone, state: blank(), tab: 'insert', onTab: none, run: none, focus: none, kinds: [], kind: 'paragraph', onKind: none, view: { paged: false, setPaged: none, zoom: 1, setZoom: none, fit: 1, phone: false }, onConvert: none, calc: false, onCalcEnd: none, picture }).bar
}
export const openInsert = (host: HTMLElement, calc: boolean, said: (x: string) => void, picture?: DocBar['picture']) => show(host, <DocInsert calc={calc} said={said} picture={picture} />)
// [/feature:officeribbon]
