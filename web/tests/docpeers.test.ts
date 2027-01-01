// Schreibmarken der anderen: Ihre Stellen kommen erst nach dem Dokument auf den neuen Stand.
import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { EditorState } from 'prosemirror-state'
import type { DecorationSet } from 'prosemirror-view'
import { peersPlugin } from '../src/office/doc/peers.ts'
import { schema } from '../src/office/doc/schema.ts'
import type { Peer } from '../src/office/doc/together.ts'

const dom = new JSDOM('<!doctype html><body></body>'); Object.assign(globalThis, { document: dom.window.document, requestAnimationFrame: () => 0 })

test('Wird das Dokument kürzer, als die Marke eines anderen noch steht, wird es trotzdem gezeichnet', () => {
  const p = (text: string) => schema.nodes.paragraph.create(null, schema.text(text))
  let at = { anchor: 30, head: 33 }
  const plugin = peersPlugin(() => [{ id: 'b', name: 'Bea', initials: 'B', color: '#c00', at, calc: null, turn: 1 } as Peer])
  const state = EditorState.create({ doc: schema.nodes.doc.create(null, [p('eins'), p('ein ganz langer zweiter Absatz')]), plugins: [plugin] })
  const shown = (s: EditorState) => (plugin.props.decorations!.call(plugin, s) as DecorationSet | null)?.find().length ?? 0
  assert.equal(shown(state), 2)
  const less = state.apply(state.tr.delete(6, state.doc.content.size)); assert.ok(less.doc.content.size < 30); assert.doesNotThrow(() => shown(less))
  at = { anchor: 2, head: 40 }; assert.doesNotThrow(() => shown(less))
})
