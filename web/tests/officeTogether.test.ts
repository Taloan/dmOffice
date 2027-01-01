import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { http, rng, Server, Time } from './coedit.ts'
const dom = new JSDOM('')
Object.assign(globalThis, { DOMParser: dom.window.DOMParser, Node: dom.window.Node, document: dom.window.document })
const { EditorState, TextSelection, NodeSelection } = await import('prosemirror-state')
const { undo, redo, undoDepth } = await import('prosemirror-history')
const { undo: safeUndo, redo: safeRedo, undoHistory } = await import('../src/office/doc/undoSafe.ts')
const { splitBlock, setBlockType, wrapIn, lift, joinBackward } = await import('prosemirror-commands')
const { wrapInList, liftListItem } = await import('prosemirror-schema-list')
const { addRowAfter, addColumnAfter, deleteRow, deleteColumn, TableMap } = await import('prosemirror-tables')
const { findWrapping, DocAttrStep, Step, Transform } = await import('prosemirror-transform')
const { readDoc, writeDoc, usedFiles } = await import('../src/office/doc/format.ts')
const { schema } = await import('../src/office/doc/schema.ts')
const { indent, insertTable, setAlign, setStyle } = await import('../src/office/doc/commands.ts')
const { KindStep, setKind } = await import('../src/office/doc/kind.ts')
const T = await import('../src/office/doc/calcTools.ts')
const C = await import('../src/office/doc/calc.ts')
const K = await import('../src/office/doc/commentStore.ts') // [feature:doccomments]
const { changes, DocCollab, guard, tidyPlugins } = await import('../src/office/doc/together.ts')
type State = InstanceType<typeof EditorState>
type Doc = State['doc']

const N = schema.nodes, p = (t = '') => N.paragraph.create(null, t ? schema.text(t) : null)
const calc = (id: string, cells: object, x: object = {}) => N.calc.create({ id, table: { format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 's' + id, name: 'Tabelle', cells }] }, priv: [], rows: 4, cols: 4, lines: 'all', ...x })
const field = (table: string, cell: string) => N.value.create({ table, cell })
const file = (...list: Doc[]) => writeDoc({ doc: schema.node('doc', null, list), files: {} })
const cellsOf = (doc: Doc, id = 'calc1') => T.calcsOf(doc).get(id)!.attrs.table.sheets[0].cells
const PNG = 'iVBORw0KGgo='

class Device {
  state!: State; c: InstanceType<typeof DocCollab>; reloads = 0
  constructor(time: Time, server: Server, user: string, cut?: () => boolean) {
    this.c = new DocCollab({
      transport: server.net(user, cut), path: 'x.dmdoc', clock: time, onChange: () => {}, onReplace: () => { this.reloads++ },
      host: { state: () => this.state, dispatch: tr => this.dispatch(tr) },
      onLoad: doc => { this.state = EditorState.create({ doc, plugins: [...undoHistory(undo, redo), ...tidyPlugins(), guard(() => this.c.canEdit)] }) },
    })
  }
  dispatch = (tr: State['tr']) => { this.state = this.c.apply(this.state, tr) }
  get doc() { return this.state.doc }
  run(cmd: (s: State, d: (tr: State['tr']) => void) => boolean) { return cmd(this.state, this.dispatch) }
  type(at: number, text: string) { this.dispatch(this.state.tr.insertText(text, at)) }
  calc(id: string, ops: any[], set?: object) { const tr = T.calcTr(this.state, id, ops, set); if (tr) this.dispatch(tr) }
  text() { return this.doc.textBetween(0, this.doc.content.size, '|', n => n.type === N.value ? '[' + n.attrs.cell + ']' : '') }
  get open() { return (this.c as any).own.length as number }
  get confirmed() { return (this.c as any).confirmed as Doc }
}
const join = async (time: Time, server: Server, user: string, cut?: () => boolean) => {
  for (;;) { const d = new Device(time, server, user, cut); let done = 0; d.c.start().then(() => { done = 1 }, e => { if (e.status || !/Netz/.test(e.message)) throw e; done = 2 }); await time.run(60_000, () => done > 0); if (done === 1) return d }
}
const quiet = (server: Server, all: Device[]) => () => all.every(d => d.c.status === 'live' && !d.c.unsent && !d.c.unsaved && (d.c as any).seq === server.head)
const settle = async (time: Time, server: Server, all: Device[]) => {
  assert.ok(await time.run(600_000, quiet(server, all)), 'kommt nicht zur Ruhe: ' + all.map(d => d.c.status + d.c.unsent + d.c.unsaved))
  for (const d of all) { d.doc.check(); assert.ok(d.doc.eq(all[0].doc), 'verschiedene Stände\n' + d.text() + '\n' + all[0].text()); assert.ok(d.doc.eq(d.confirmed)) }
  assert.ok(readDoc(server.text).doc.eq(all[0].doc), 'Datei ist anders')
}
const two = async (text: string, seed = 1) => { const time = new Time(rng(seed)), server = new Server(time, text), a = await join(time, server, 'A'), b = await join(time, server, 'B'); await time.run(500); return { time, server, a, b, done: () => settle(time, server, [a, b]) } }

// Zu jeder Angabe am Dokument zwei gültige Werte. Kommt im Schema eine dazu, gehört sie hierher.
const line = (text: string) => [{ type: 'paragraph', content: [{ type: 'text', text }] }]
const ATTRS: Record<string, [unknown, unknown]> = {
  page: [{ size: 'a5', land: false, m: [20, 20, 20, 20] }, { size: 'a4', land: true, m: [25, 25, 25, 25] }], head: [{ l: 'Links', c: '', r: '' }, { l: '', c: '{page}', r: '' }], foot: [{ l: '', c: 'Fuß', r: '' }, { l: '', c: '', r: 'Rechts' }],
  comments: [{ komm1: { id: 'komm1', t: 'Eins' } }, { komm1: { id: 'komm1', t: 'Zwei' } }], headnum: [true, false], track: [true, false],
}
const switches = async (on: boolean) => {
  void on
}
describe('Dokument gemeinsam: Angaben am Dokument', () => {
  before(() => switches(true)); after(() => switches(false))
  const names = Object.keys(N.doc.spec.attrs ?? {}), base = () => schema.node('doc', null, [p('Hallo Welt'), p('Ende')])
  /** Kommt bei den anderen nicht an: Sie lesen den Schritt nicht */
  class Unread extends DocAttrStep { toJSON() { return { stepType: 'unbekannt' } } }
  /** Lässt sich nicht genau zurücknehmen */
  class Stuck extends DocAttrStep { invert() { return new DocAttrStep(this.attr, this.value) as InstanceType<typeof DocAttrStep> } }
  it('der Unterschied zweier Stände umfasst jede Angabe und lässt sich zurücknehmen', () => {
    assert.deepEqual(names.filter(k => !ATTRS[k]), [])
    const all: Doc[] = [base(), schema.node('doc', null, [p('Hallo neue Welt')])]
    for (const k of names) for (const v of ATTRS[k]) all.push(schema.node('doc', { [k]: v }, all[all.length % 2].content))
    all.push(schema.node('doc', Object.fromEntries(names.map(k => [k, ATTRS[k][0]])), base().content), schema.node('doc', Object.fromEntries(names.map(k => [k, ATTRS[k][1]])), all[1].content))
    for (const from of all) for (const to of all) for (const whole of [false, true]) {
      const list = changes(from, to, whole), tr = new Transform(from)
      for (const s of list) tr.step(s)
      assert.ok(tr.doc.eq(to), JSON.stringify([from, to])); tr.doc.check()
      assert.equal(list.length === 0, from.eq(to))
      if (whole) { for (let i = list.length - 1; i >= 0; i--) tr.step(list[i].invert(tr.docs[i])); assert.ok(tr.doc.eq(from)) }
    }
  })
  it('weicht nach dem Senden nur eine Angabe ab, gilt der Stand, den alle haben', async () => {
    for (const k of names) for (const text of [false, true]) {
      const { a, done } = await two(writeDoc({ doc: base(), files: {} })), tr = a.state.tr.step(new Unread(k, ATTRS[k][0]))
      a.dispatch(text ? tr.insertText('!', 3) : tr); await done(); assert.equal(a.text(), text ? 'Ha!llo Welt|Ende' : 'Hallo Welt|Ende', k); assert.equal(a.c.repairs, 1)
    }
  })
  it('weicht nur eine Angabe ab, während ein weiterer eigener Schritt wegfällt, gilt ebenfalls der gemeinsame Stand', async () => {
    // Je nach Leitung kommt der eine oder der andere zuerst an
    for (const k of names) for (let seed = 1; seed <= 10; seed++) {
      const { a, b, done, time } = await two(writeDoc({ doc: base(), files: {} }), seed)
      a.dispatch(a.state.tr.step(new Unread(k, ATTRS[k][0]))); await time.run(1)
      a.dispatch(a.state.tr.addMark(14, 16, schema.marks.bold.create())); await time.run(5000, () => a.open === 1)
      // Der andere löscht den Absatz, in dem hier noch etwas offen ist
      b.dispatch(b.state.tr.delete(12, 18)); await done(); assert.equal(a.text(), 'Hallo Welt'); assert.ok(a.doc.eq(b.doc), k)
    }
  })
  it('lässt sich ein eigener Schritt nicht genau zurücknehmen, kommt jede offene Angabe trotzdem an', async () => {
    for (const k of names) for (const text of [false, true]) {
      const { a, b, done } = await two(writeDoc({ doc: base(), files: {} })), tr = a.state.tr.step(new Stuck(k, ATTRS[k][1]))
      const want = JSON.stringify(schema.node('doc', { [k]: ATTRS[k][1] }, base().content).attrs[k])
      a.dispatch(text ? tr.insertText('!', 3) : tr); b.type(1, 'B'); await done()
      assert.equal(JSON.stringify(b.doc.attrs[k]), want, k); assert.equal(b.text(), text ? 'BHa!llo Welt|Ende' : 'BHallo Welt|Ende', k)
    }
  })
})

describe('Dokument gemeinsam: Text', () => {
  it('gleichzeitiges Tippen im selben Absatz', async () => {
    const { a, b, done } = await two(file(p('Hallo Welt')))
    a.type(7, 'schöne '); b.type(11, '!'); b.type(1, 'Na, ')
    await done()
    assert.equal(a.text(), 'Na, Hallo schöne Welt!')
  })
  it('Schreibmarke bleibt stehen, wenn ein anderer an ihr schreibt; offene Formatierung bleibt', async () => {
    const { a, b, time, done } = await two(file(p('Hallo')))
    a.dispatch(a.state.tr.setSelection(TextSelection.create(a.doc, 6))); a.dispatch(a.state.tr.setStoredMarks([schema.marks.bold.create()]))
    b.type(6, ' Welt'); await time.run(2000)
    assert.deepEqual([a.state.selection.head, a.state.storedMarks?.length, a.text()], [6, 1, 'Hallo Welt'])
    await done()
  })
  it('Rückgängig nimmt nur Eigenes zurück, auch nach fremden Änderungen davor', async () => {
    const { a, b, time, done } = await two(file(p('eins'), p('zwei')))
    a.type(1, 'A '); await time.run(2000); b.type(1, 'B '); b.type(b.doc.content.size - 1, ' von B'); await time.run(2000)
    a.type(a.doc.content.size - 1, ' von A'); await time.run(2000)
    a.run(undo); a.run(undo); assert.equal(undoDepth(a.state), 0); await done()
    assert.equal(b.text(), 'B eins|zwei von B')
    a.run(redo); a.run(redo); await done(); assert.equal(b.text(), 'B A eins|zwei von B von A')
    b.run(undo); await done(); assert.equal(a.text(), 'B A eins|zwei von A')
  })
  it('Löschen eines Absatzes, in dem ein anderer gerade schreibt', async () => {
    const { a, b, done } = await two(file(p('eins'), p('zwei'), p('drei')))
    a.dispatch(a.state.tr.delete(6, 12)); b.type(9, 'XX'); await done()
    assert.equal(a.text(), 'eins|drei'); b.run(undo); await done()
  })
  it('Bilder kommen mit dem Schritt, auch nach Löschen und Rückgängig', async () => {
    const { a, b, server, time, done } = await two(file(p('Bild:')))
    a.c.addFile('bild1', { name: 'x.png', mime: 'image/png', data: PNG }); a.dispatch(a.state.tr.insert(6, N.image.create({ file: 'bild1' }))); await done()
    assert.equal(b.c.files.bild1.data, PNG); assert.equal(readDoc(server.text).files.bild1.data, PNG)
    b.dispatch(b.state.tr.delete(6, 7)); await done(); assert.deepEqual(readDoc(server.text).files, {})
    const late = await join(time, server, 'C'); b.run(undo); await settle(time, server, [a, b, late])
    assert.equal(late.c.files.bild1.data, PNG); assert.ok(usedFiles(a.doc).has('bild1'))
  })
})

describe('Dokument gemeinsam: rechnende Tabellen', () => {
  const start = file(p('Summe '), calc('calc1', { A1: { v: 1 }, A2: { v: 2 }, B2: { f: 'A1+A2' } }), N.paragraph.create(null, [schema.text('Wert '), field('calc1', 'B2')]))
  it('Werte, eingefügte Zeilen und Wertfeld gleichzeitig', async () => {
    const { a, b, done } = await two(start)
    a.calc('calc1', [{ t: 'ins', s: 'scalc1', axis: 'row', at: 0, n: 1 }]); b.calc('calc1', [{ t: 'val', s: 'scalc1', c: { A2: { v: 20 } } }]); b.type(1, 'Die ')
    await done()
    assert.deepEqual([cellsOf(a.doc).A3.v, cellsOf(a.doc).B3.f, T.valueText(a.doc, field('calc1', 'B3'))], [20, 'A2+A3', '21']); assert.ok(a.text().endsWith('[B3]'))
    a.run(undo); await done(); assert.equal(cellsOf(b.doc).A2.v, 20); assert.ok(b.text().endsWith('[B2]'))
  })
  it('Wertfeld eines anderen auf eine Zelle, die gerade verschoben wird', async () => {
    const { a, b, done } = await two(start)
    a.calc('calc1', [{ t: 'ins', s: 'scalc1', axis: 'row', at: 0, n: 2 }]); b.dispatch(b.state.tr.insert(1, field('calc1', 'A2'))); await done()
    assert.ok(a.text().startsWith('[A4]')); assert.ok(a.text().endsWith('[B4]'))
    const x = await two(start, 5)
    x.b.calc('calc1', [{ t: 'ins', s: 'scalc1', axis: 'row', at: 0, n: 2 }]); await x.time.run(40); x.a.dispatch(x.a.state.tr.insert(1, field('calc1', 'A2'))); await x.done()
    assert.ok(x.a.text().startsWith('[A4]'))
  })
  it('Gelöschter Text mit Wertfeld kommt mit der neuen Adresse zurück', async () => {
    const { a, b, done } = await two(start), at = T.fieldsOf(a.doc)[0].pos
    a.dispatch(a.state.tr.delete(at - 3, at + 1)); await done()
    b.calc('calc1', [{ t: 'ins', s: 'scalc1', axis: 'row', at: 1, n: 1 }]); await done(); a.run(undo); await done()
    assert.ok(b.text().endsWith('Wert [B3]'))
  })
  it('Rückgängig lässt fremde Werte stehen', async () => {
    const { a, b, done } = await two(start), set = (d: Device, v: number, k = 'A1') => d.calc('calc1', [{ t: 'val', s: 'scalc1', c: { [k]: { v } } }])
    set(a, 5); await done(); set(a, 6); set(a, 7, 'C1'); await done(); set(b, 9); await done()
    a.run(undo); await done(); assert.deepEqual([cellsOf(b.doc).A1.v, cellsOf(b.doc).C1], [9, undefined])
    a.run(undo); await done(); assert.equal(cellsOf(b.doc).A1.v, 9); b.run(undo); await done(); assert.equal(cellsOf(a.doc).A1.v, 6)
  })
  it('Zweimal Rückgängig, während Schritte anderer eintreffen', async () => {
    const { a, b, time, done } = await two(start), set = (d: Device, v: number, k = 'A1') => d.calc('calc1', [{ t: 'val', s: 'scalc1', c: { [k]: { v } } }])
    set(a, 5); set(a, 6); await done(); a.run(undo); set(b, 1, 'D4'); await time.run(300); a.run(undo); await done(); assert.equal(cellsOf(b.doc).A1.v, 1)
  })
  it('Interne Spalten wandern mit; gleichzeitig gekennzeichnete bleiben beide intern', async () => {
    const { a, b, done } = await two(start), priv = () => T.calcsOf(a.doc).get('calc1')!.attrs.priv
    a.calc('calc1', [], { priv: [1] }); b.calc('calc1', [{ t: 'ins', s: 'scalc1', axis: 'col', at: 0, n: 1 }]); await done(); assert.deepEqual(priv(), [2])
    a.calc('calc1', [], { priv: [1, 2] }); b.calc('calc1', [], { priv: [2, 3] }); await done(); assert.deepEqual(priv(), [1, 2, 3])
  })
  it('Gespeichert wird auch der Stand für Ansehende', async () => {
    const time = new Time(rng(3)), server = new Server(time, start), seen: (string | undefined)[] = [], net = server.net.bind(server)
    server.net = (u, c) => { const t = net(u, c); return { ...t, save: b => { seen.push(b.public); return t.save(b) } } }
    const a = await join(time, server, 'A'); a.calc('calc1', [{ t: 'val', s: 'scalc1', c: { A1: { v: 4711 } } }]); await settle(time, server, [a])
    a.calc('calc1', [], { priv: [0] }); await settle(time, server, [a])
    assert.equal(seen[0], undefined); assert.ok(seen.at(-1) && !seen.at(-1)!.includes('4711') && seen.at(-1)!.includes('4713'))
  })
})

describe('Dokument gemeinsam: Tabellen und Ungültiges', () => {
  it('Zeile und Spalte gleichzeitig: eine gültige Tabelle, auf allen Geräten dieselbe', async () => {
    const { a, b, done } = await two(file(p('x')))
    a.run(insertTable(2, 2) as any); await done()
    const at = a.doc.content.size > 10 ? 6 : 1
    for (const d of [a, b]) d.dispatch(d.state.tr.setSelection(TextSelection.near(d.doc.resolve(at))))
    a.run(addRowAfter as any); b.run(addColumnAfter as any); await done()
    let t: Doc | undefined; a.doc.descendants(n => { if (n.type === N.table) t = n }); const m = TableMap.get(t!)
    assert.deepEqual([m.width, m.height, m.problems], [3, 3, null])
  })
  it('Ungültige Schritte fallen überall weg', async () => {
    const { a, b, server, done } = await two(file(p('Text'), calc('calc1', { A1: { v: 1 } })))
    const bad = (s: object[], f?: object) => { server.steps.push({ seq: server.head + 1, user: 'X', key: 'x:' + server.head, data: JSON.stringify({ s, f }) }); server.ring() }
    bad([{ stepType: 'gibtsnicht' }, { stepType: 'replace', from: 1, to: 999 }, { stepType: 'attr', pos: 0, attr: 'align', value: 'javascript' }, { stepType: 'addMark', from: 1, to: 3, mark: { type: 'link', attrs: { href: 'javascript:1' } } },
      { stepType: 'replace', from: 6, to: 6, slice: { content: [{ type: 'bullet_list' }] } }, { stepType: 'replace', from: 6, to: 6, slice: { content: [{ type: 'image', attrs: { file: '../x' } }] } }, { stepType: 'calc', pos: 0, ops: [] },
      { stepType: 'replace', from: 1, to: 1, slice: { content: [{ type: 'text', text: 'ok ' }] } }], { '../x': { name: 'a', mime: 'image/svg+xml', data: 'eA==' } })
    server.steps.push({ seq: server.head + 1, user: 'X', key: 'x:9', data: 'kaputt' }); server.ring(); a.type(1, 'A'); await done()
    assert.equal(b.text().replace(/\|.*/s, ''), 'ok AText'); assert.deepEqual(b.c.files, {})
  })
})

describe('Dokument gemeinsam: Verbindung, Datei, Rechte', () => {
  it('ohne Verbindung weiterschreiben, danach zusammenführen', async () => {
    const time = new Time(rng(4)), server = new Server(time, file(p('Start'))); let off = false
    const a = await join(time, server, 'A', () => off), b = await join(time, server, 'B'); off = true
    for (let i = 0; i < 20; i++) { a.type(a.doc.content.size - 1, 'a'); b.type(1, 'b'); await time.run(700) }
    assert.equal(a.c.status, 'offline'); assert.ok(a.c.unsent && a.c.canEdit); off = false; a.c.retry(); await settle(time, server, [a, b])
    assert.equal(a.text(), 'b'.repeat(20) + 'Start' + 'a'.repeat(20))
  })
  it('von außen geändert: laden, überschreiben, nur ansehen bis zur Entscheidung', async () => {
    for (const keep of ['useFile', 'useShared'] as const) {
      const { a, b, server, time } = await two(file(p('Text'))); server.down = true; a.type(1, 'Mein '); server.down = false; server.change(file(p('Anders')))
      await time.run(20_000, () => a.c.status === 'conflict'); assert.equal(a.c.status, 'conflict'); assert.ok(!a.c.canEdit); a.type(1, 'X'); assert.equal(a.text(), 'Mein Text')
      void a.c[keep](); await time.run(60_000); await settle(time, server, [a, b]); assert.equal(b.text(), keep === 'useFile' ? 'Anders' : 'Mein Text')
    }
  })
  it('Recht entzogen: Offenes bleibt sichtbar', async () => {
    const { a, server, time } = await two(file(p('Text'))); server.writes = false; a.type(1, 'Mein '); await time.run(5000)
    assert.ok(!a.c.canEdit && a.c.unsent); a.type(1, 'X'); assert.equal(a.text(), 'Mein Text'); assert.equal(server.head, 0)
    server.writes = true; server.ring(); await time.run(40_000, () => !a.c.unsent); assert.equal(server.head, 1)
  })
  it('Ansehende: neuer Stand nach jedem Speichern, ohne Schritte', async () => {
    const time = new Time(rng(2)), server = new Server(time, file(p('Text')))
    const d = new Device(time, server, 'L'); let text = server.text, n = 0
    ;(d.c as any).o.transport = { ...server.net('L'), open: async () => ({ state: 'ok', id: 1, path: 'x.dmdoc', write: false, session: 'read-' + n, base: 0, head: 0, etag: String(n), text, steps: [], known: null }), wait: async (b: any) => { await new Promise<void>(r => { time.after(1000, r) }); return b.session === 'read-' + n ? { state: 'ok', steps: [], head: 0, base: 0, write: false, path: 'x.dmdoc', people: [], tag: 't' } : { state: 'changed' } } }
    await d.c.start(); assert.ok(!d.c.canEdit); await time.run(5000); text = file(p('Neu')); n++; await time.run(5000); assert.deepEqual([d.text(), d.c.status, d.reloads], ['Neu', 'live', 1])
    ;(d.c as any).o.transport.open = async () => { throw http(403) }; n++; await time.run(5000); assert.equal(d.c.status, 'gone'); assert.equal((d.c as any).problem?.status, 403)
  })
})

describe('Dokument gemeinsam: Auswahl der anderen', () => {
  it('wandert mit fremden und eigenen Schritten', async () => {
    const { a, b, time, done } = await two(file(p('Hallo Welt'))), me = (b.c as any).client as string
    const tell = () => { (a.c as any).people = [{ client: me, name: 'Bea Muster', color: 1, sel: (b.c as any).sel, me: false }] }, at = () => { tell(); return a.c.peers()[0].at }
    b.c.place({ anchor: 7, head: 11 }); tell(); assert.deepEqual(at(), { anchor: 7, head: 11 }); assert.equal(a.c.peers()[0].initials, 'BM')
    a.type(1, 'XX'); assert.deepEqual(at(), { anchor: 9, head: 13 }); await done(); tell(); assert.deepEqual(at(), { anchor: 9, head: 13 })
    // Eigener Text schiebt die eigene Marke, fremder nicht
    b.c.place({ anchor: 13, head: 13 }); tell(); at(); b.type(13, '!!'); await time.run(2000); assert.deepEqual(at(), { anchor: 15, head: 15 }); a.type(15, '??'); await done(); assert.deepEqual(at(), { anchor: 15, head: 15 })
    b.c.place({ calc: 'calc1', box: { r1: 0, c1: 1, r2: 2, c2: 3 } }); tell(); assert.deepEqual(a.c.peers()[0].calc, { id: 'calc1', box: { r1: 0, c1: 1, r2: 2, c2: 3 } })
    for (const sel of ['x', '{}', '{"v":1,"a":-1,"h":2}', '{"v":1,"c":"x","b":[2,0,1,0]}', '{"v":99999,"a":1,"h":1}']) { (a.c as any).people[0].sel = sel; const x = a.c.peers()[0]; assert.deepEqual([x.at, x.calc], [null, null]) }
  })
})

describe('Dokument gemeinsam: langer Verlauf', () => {
  it('Rückgängig stimmt auch, nachdem der Verlauf hinter vielen fremden Schritten aufgeräumt hat', async () => {
    const time = new Time(rng(1)), server = new Server(time, file(p('Hallo'), p('Zwei'))); let off = false
    const a = await join(time, server, 'A', () => off), b = await join(time, server, 'B'), done = () => settle(time, server, [a, b])
    // Drei Schritte eines Vorgangs: tippen, tippen, das zweite Zeichen löschen
    const group = [(tr: State['tr']) => tr.insertText('w', 1), (tr: State['tr']) => tr.insertText('Z', 2), (tr: State['tr']) => tr.delete(2, 3)]
    a.dispatch(group.reduce((tr, f) => f(tr), a.state.tr)); await done()
    for (let i = 0; i < 600; i++) { b.type(b.doc.content.size - 1, 'x'); if (i % 100 === 99) await done() }
    // Ein eigener offener Schritt, während Fremdes kommt: Dabei räumt der Verlauf auf
    off = true; b.type(b.doc.content.size - 1, 'y'); a.type(a.doc.content.size - 1, '!'); await time.run(5000); off = false; a.c.retry(); await done()
    assert.ok((a.state as any).history$.done.items.length < 20, 'nicht aufgeräumt')
    a.run(undo); assert.match(a.text(), /^wHallo/); a.run(undo); assert.match(a.text(), /^Hallo\|Zweix/); await done()
  })
  it('ein Eintrag, der nicht mehr passt, sperrt Rückgängig nicht: Er entfällt, der davor ist an der Reihe, auch nach fremden Schritten', async () => {
    const U = await import('../src/office/doc/undoSafe.ts'), warn = console.warn
    console.warn = () => {}
    try {
      for (const late of [false, true]) {
        const { a, b, done } = await two(file(p('Text')))
        a.type(1, 'A'); await done(); a.type(6, 'B'); a.type(3, 'C')
        if (!late) { b.type(1, 'b'); await done() }
        const { items } = (a.state as any).history$.done; let k = items.length - 1
        while (!items.get(k).step) k--
        Object.assign(items.get(k).step, { from: 900, to: 901 })
        assert.throws(() => a.run(undo), RangeError)
        assert.ok(a.run(U.undo as any)); await done(); assert.equal(a.text(), late ? 'ATCext' : 'bATCext')
        if (late) { b.type(1, 'b'); await done() }
        assert.ok(a.run(U.undo as any)); await done(); assert.equal(a.text(), 'bTCext'); assert.ok(!a.run(U.undo as any))
        assert.ok(a.run(U.redo as any) && a.run(U.redo as any)); await done(); assert.equal(a.text(), 'bATCextB')
      }
    } finally { console.warn = warn }
  })
})

describe('Dokument gemeinsam: Rückgängig nimmt alles Eigene und nur Eigenes zurück', () => {
  it('Tippen, Löschen und Zurückholen, während Schritte eines anderen ankommen: Auch das Tippen lässt sich danach zurücknehmen', async () => {
    const { a, b, done } = await two(file(p('Hallo')))
    b.type(6, 'y'); b.type(3, 'x'); b.dispatch(b.state.tr.delete(7, 8)); b.run(undo); assert.equal(b.text(), 'Haxlloy')
    a.type(1, 'A'); await done(); assert.equal(a.text(), 'AHaxlloy')
    b.run(undo); assert.equal(b.text(), 'AHalloy'); b.run(undo); await done(); assert.equal(a.text(), 'AHallo')
    b.run(redo); b.run(redo); await done(); assert.equal(a.text(), 'AHaxlloy')
  })
  it('zu zweit und zu dritt, vieles zufällig: Haben alle alles zurückgenommen, steht der Anfang wieder da', async () => {
    const start = file(p('........'), p('....'), N.bullet_list.create(null, [N.list_item.create(null, [p('......')])]), p())
    for (let seed = 1; seed <= (Number(process.env.RUNDEN) || 40); seed++) {
      const r = rng(seed * 131 + 7), n = (k: number) => Math.floor(r() * k), time = new Time(r), server = new Server(time, start), all: [Device, string][] = []
      for (const who of ['a', 'b', 'c'].slice(0, 2 + seed % 2)) all.push([await join(time, server, who), who])
      const done = () => settle(time, server, all.map(x => x[0])), others = (d: Device, who: string) => d.text().replaceAll(who, '')
      const back = (d: Device, who: string, cmd: typeof undo) => { const was = others(d, who), did = d.run(cmd); assert.equal(others(d, who), was, `Lauf ${seed}: Fremdes geändert`); return did }
      for (let i = 0; i < 40; i++) {
        const [d, who] = all[n(all.length)], x = r(), tr = d.state.tr, spots: number[] = [], own: number[] = []
        d.doc.descendants((q, pos) => { if (q.isTextblock) spots.push(pos + 1 + n(q.content.size + 1)); if (q.isText) [...q.text!].forEach((c, k) => { if (c === who) own.push(pos + k) }) })
        // Buchstabe für Buchstabe, wie beim Schreiben: Steht Fremdes mitten in einem Schritt, ginge es mit ihm
        if (x < 0.45) { const at = spots[n(spots.length)]; for (let k = n(3); k >= 0; k--) tr.insertText(who, at); d.dispatch(tr) }
        else if (x < 0.6) { if (own.length) { const at = own[n(own.length)]; d.dispatch(tr.delete(at, at + 1)) } }
        else back(d, who, x < 0.85 ? undo : redo)
        if (r() < 0.6) await time.run(n(600))
      }
      await done()
      for (const [d, who] of all) { while (back(d, who, undo)) if (r() < 0.3) await time.run(n(300)); if (r() < 0.5) await done() }
      await done(); assert.ok(all[0][0].doc.eq(readDoc(start).doc), `Lauf ${seed}: ${all[0][0].text()}`)
      all.forEach(x => x[0].c.close())
    }
  })
})

// ---------------- Art und Angaben eines Absatzes ----------------

describe('Dokument gemeinsam: Art und Angaben eines Absatzes', () => {
  const show = (d: Device) => d.doc.content.content.map(n => `${n.type === N.heading ? 'h' + n.attrs.level : n.type.name[0]}:${n.textContent}${n.attrs.align ? ':' + n.attrs.align : ''}${n.attrs.indent ? ':' + n.attrs.indent : ''}`).join(' ')
  const pick = (d: Device, from: number, to = from) => d.dispatch(d.state.tr.setSelection(TextSelection.create(d.doc, from, to)))
  /** A ist ohne Verbindung, während beide arbeiten */
  const apart = async (list: Doc[], mine: (a: Device) => void, theirs: (b: Device) => void, seed = 1) => {
    const time = new Time(rng(seed)), server = new Server(time, file(...list)); let off = false
    const a = await join(time, server, 'A', () => off), b = await join(time, server, 'B'); await time.run(500)
    off = true; mine(a); theirs(b); await time.run(2000); off = false
    const done = () => settle(time, server, [a, b]); await done()
    return { a, b, done }
  }
  const joinTwo = (b: Device) => { pick(b, 7); assert.ok(b.run(joinBackward)) }
  const three = () => [p('eins'), p('zwei'), p('drei')]

  it('eine ohne Verbindung geänderte Art bleibt und lässt sich zurücknehmen, wenn ein anderer dort Absätze verbindet', async () => {
    for (const [style, want] of [['h2', 'h2'], ['title', 't']] as const) {
      const { a, done } = await apart(three(), a => { pick(a, 2); assert.ok(a.run(setStyle(style))) }, joinTwo)
      assert.equal(show(a), `${want}:einszwei p:drei`)
      assert.ok(a.run(undo)); await done(); assert.equal(show(a), 'p:einszwei p:drei')
      assert.ok(a.run(redo)); await done(); assert.equal(show(a), `${want}:einszwei p:drei`)
    }
  })
  it('auch zurück zum Absatz, mit der alten Ebene beim Zurücknehmen', async () => {
    const { a, done } = await apart([N.heading.create({ level: 3, align: 'right' }, schema.text('eins')), p('zwei'), p('drei')], a => { pick(a, 2); assert.ok(a.run(setStyle('paragraph'))) }, joinTwo)
    assert.equal(show(a), 'p:einszwei:right p:drei')
    assert.ok(a.run(undo)); await done(); assert.equal(show(a), 'h3:einszwei:right p:drei')
  })
  it('teilt der andere den Absatz, behält der erste Teil die neue Art', async () => {
    const { a, done } = await apart(three(), a => { pick(a, 2); assert.ok(a.run(setStyle('h1'))) }, b => { pick(b, 3); assert.ok(b.run(splitBlock)) })
    assert.equal(show(a), 'h1:ei p:ns p:zwei p:drei')
    assert.ok(a.run(undo)); await done(); assert.equal(show(a), 'p:ei p:ns p:zwei p:drei')
  })
  it('löscht der andere den Absatz ganz, bleibt kein leerer übrig', async () => {
    for (const cmd of [setStyle('h2'), setAlign('center'), indent(1)]) {
      const { a, done } = await apart(three(), a => { pick(a, 8); assert.ok(a.run(cmd)) }, b => b.dispatch(b.state.tr.delete(6, 12)))
      assert.equal(show(a), 'p:eins p:drei'); a.run(undo); await done(); assert.equal(show(a), 'p:eins p:drei')
    }
  })
  it('ändert einer die Art und der andere Angaben, bleibt beides, auch nach Rückgängig', async () => {
    const { a, done } = await apart(three(), a => { pick(a, 2); a.run(setStyle('h2')) }, b => { pick(b, 2); b.run(setAlign('center')); b.run(indent(1)) })
    assert.equal(show(a), 'h2:eins:center:1 p:zwei p:drei')
    a.run(undo); await done(); assert.equal(show(a), 'p:eins:center:1 p:zwei p:drei')
  })
  it('wird daraus inzwischen der erste Absatz eines Listenpunkts, entfällt die Überschrift auf allen Geräten', async () => {
    const { a } = await apart(three(), a => { pick(a, 2); a.run(setStyle('h2')) }, b => { pick(b, 2); assert.ok(b.run(wrapInList(N.bullet_list))) })
    assert.deepEqual(a.doc.content.content.map(n => n.type.name), ['bullet_list', 'paragraph', 'paragraph'])
  })
  it('mit nachverfolgten Änderungen: Der wieder eingesetzte Absatz behält die neue Art', async () => {
    const { trackPlugin } = await import('../src/office/doc/trackPlugin.ts')
    const doc = schema.node('doc', { track: true }, three()); let s = EditorState.create({ doc, plugins: [...undoHistory(undo, redo), trackPlugin({ by: () => 'A' })] })
    s = s.apply(s.tr.setSelection(TextSelection.create(s.doc, 2))); setStyle('h2')(s, tr => { s = s.apply(tr) })
    assert.equal(s.doc.firstChild!.type, N.heading); assert.equal(s.doc.textContent, 'einszweidrei'); assert.equal(s.doc.firstChild!.attrs.trk, null)
    s = s.apply(s.tr.delete(1, 5)); assert.equal(s.doc.textContent, 'einszweidrei')
    undo(s, tr => { s = s.apply(tr) }); undo(s, tr => { s = s.apply(tr) }); assert.ok(s.doc.eq(doc))
  })
  it('der Schritt: anwenden, umkehren, lesen; Ungültiges fällt weg', async () => {
    const doc = schema.node('doc', null, [N.heading.create({ level: 4, align: 'center' }, schema.text('eins')), N.quote.create(null, p('zwei')), N.rule.create()])
    for (const to of [N.paragraph, N.title, N.heading]) {
      const tr = new Transform(doc); setKind(tr, 0, to, { indent: 2, align: null, level: 2 })
      const s = tr.steps[0], back = Step.fromJSON(schema, JSON.parse(JSON.stringify(s.invert(doc)))), again = Step.fromJSON(schema, JSON.parse(JSON.stringify(s)))
      assert.equal(tr.steps.length, 1); assert.ok(again.apply(doc).doc!.eq(tr.doc)); assert.ok(back.apply(tr.doc).doc!.eq(doc)); assert.ok(back.invert(tr.doc).apply(doc).doc!.eq(tr.doc)); tr.doc.check()
    }
    const none = new Transform(doc); setKind(none, 0, N.heading, doc.firstChild!.attrs); assert.equal(none.steps.length, 0)
    for (const [pos, type] of [[6, N.paragraph], [0, N.quote], [0, N.table_cell], [doc.content.size - 1, N.paragraph], [3, N.paragraph]] as const) assert.ok(new KindStep(pos, type, {}).apply(doc).failed)
    for (const j of [{ pos: -1, set: {} }, { pos: 0 }, { pos: 0, set: [] }, { pos: 0, set: {}, type: 'gibtsnicht' }, { pos: 0, set: {}, type: 'constructor' }]) assert.throws(() => Step.fromJSON(schema, { stepType: 'dmKind', ...j }), RangeError)
    const { a, b, done, server, time } = await two(file(...three()))
    for (const set of [{ align: 'schief' }, { indent: 99 }, { level: 'x' }]) server.steps.push({ seq: server.head + 1, user: 'C', key: 'c' + server.head, data: JSON.stringify({ s: [{ stepType: 'dmKind', pos: 0, type: 'heading', set }] }) } as any)
    server.ring(); await time.run(5000); b.type(1, 'x'); await done(); assert.equal(show(a), 'p:xeins p:zwei p:drei')
  })
  it('„# “ am Anfang bleibt eine Überschrift, wenn ein anderer dort Absätze verbindet', async () => {
    const { typing } = await import('../src/office/doc/commands.ts')
    const type = (a: Device) => { a.type(1, '#'); pick(a, 2); assert.ok((typing.props as any).handleTextInput.call(typing, { state: a.state, dispatch: a.dispatch, composing: false }, 2, 2, ' ')) }
    const { a, done } = await apart(three(), type, joinTwo)
    assert.equal(show(a), 'h1:einszwei p:drei'); a.run(undo); a.run(undo); await done(); assert.equal(show(a).startsWith('p:'), true)
  })
  it('Zufall zu zweit: Art, Angaben, Verbinden, Teilen, Löschen, Rückgängig, mit und ohne Verbindung', async () => {
    const rounds = Number(process.env.RUNDEN) || 60, warn = console.warn; console.warn = () => {}
    try {
    for (let seed = 1; seed <= rounds; seed++) {
      const r = rng(seed * 31), n = (k: number) => Math.floor(r() * k), time = new Time(r), server = new Server(time, file(p('eins eins'), N.heading.create({ level: 2 }, schema.text('zwei')), p('drei drei'), N.quote.create(null, [p('vier'), p('fünf')]), p('sechs')))
      const off = [false, false], all: Device[] = []
      try {
        for (const i of [0, 1]) all.push(await join(time, server, 'U' + i, () => off[i]))
        for (let k = 0; k < 50; k++) {
          const i = n(2), d = all[i], x = r(), at = () => TextSelection.near(d.doc.resolve(n(d.doc.content.size + 1))), a = at(), b = r() < 0.3 ? at() : a
          d.dispatch(d.state.tr.setSelection(TextSelection.between(a.$from, b.$to))); const $f = d.state.selection.$from
          if (x < 0.28) d.run(setStyle((['paragraph', 'title', 'h1', 'h2', 'h3'] as const)[n(5)]))
          else if (x < 0.4) d.run(setAlign(['left', 'center', 'right'][n(3)]))
          else if (x < 0.46) d.run(indent(r() < 0.6 ? 1 : -1))
          else if (x < 0.58) { pick(d, $f.start()); d.run(joinBackward) }
          else if (x < 0.66) d.run(splitBlock as any)
          else if (x < 0.74) { if ($f.node(-1).childCount > 1) d.dispatch(d.state.tr.delete($f.before(), $f.after())) }
          else if (x < 0.82) d.type($f.pos, 'w' + k)
          else d.run(r() < 0.7 ? safeUndo : safeRedo)
          d.doc.check()
          if (r() < 0.15) off[i] = !off[i]
          if (r() < 0.5) await time.run(n(400))
        }
        off.fill(false); all.forEach(d => d.c.retry()); await settle(time, server, all)
        for (const d of all) for (let k = 0; k < 30; k++) d.run(safeUndo)
        await settle(time, server, all); for (const d of all) assert.equal(d.c.repairs, 0)
      } catch (e) { (e as Error).message = `Lauf ${seed}: ${(e as Error).message}`; throw e } finally { all.forEach(d => d.c.close()) }
    }
    } finally { console.warn = warn }
  })
})

// ---------------- Zufall ----------------

const step = (d: Device, r: () => number, mark: number) => {
  const n = (k: number) => Math.floor(r() * k), { doc } = d, size = doc.content.size, s = () => d.state
  const spot = () => TextSelection.near(doc.resolve(n(size + 1))), calcs = [...T.calcsOf(doc).keys()], x = r()
  const select = (wide = false) => { const a = spot(), b = wide ? TextSelection.near(doc.resolve(Math.min(size, a.from + n(12)))) : a; d.dispatch(s().tr.setSelection(TextSelection.between(a.$from, b.$to))) }
  if (x < 0.25) { const a = spot(); if (a.$from.parent.inlineContent) d.type(a.from, 'w' + mark + ' ') }
  else if (x < 0.33) { select(true); d.dispatch(s().tr.deleteSelection()) }
  else if (x < 0.38) { select(); d.run(splitBlock as any) }
  else if (x < 0.43) { select(true); const m = ['bold', 'italic', 'strike'][n(3)]; const { from, to } = s().selection; d.dispatch(r() < 0.7 ? s().tr.addMark(from, to, schema.marks[m].create()) : s().tr.removeMark(from, to, schema.marks[m])) }
  else if (x < 0.47) { select(true); d.run([setBlockType(N.heading, { level: 1 + n(3) }), wrapIn(N.quote), wrapInList(N.bullet_list), lift, liftListItem(N.list_item), setBlockType(N.paragraph)][n(6)] as any) }
  else if (x < 0.5) { select(); d.run([insertTable(2, 2), addRowAfter, addColumnAfter, deleteRow, deleteColumn][n(5)] as any) }
  else if (x < 0.53) { const id = 'neu' + mark, a = spot(); d.dispatch(T.replaceWithCalc(s().tr, a.from, a.from, calc(id, { A1: { v: mark } }).attrs as any)) }
  else if (x < 0.56) { const a = spot(); if (calcs.length && a.$from.parent.inlineContent) d.dispatch(s().tr.insert(a.from, field(calcs[n(calcs.length)], 'AB'[n(2)] + (1 + n(4))))) }
  else if (x < 0.58) { const id = 'bild' + mark, a = spot(); d.c.addFile(id, { name: 'b', mime: 'image/png', data: PNG }); if (a.$from.parent.inlineContent) d.dispatch(s().tr.insert(a.from, N.image.create({ file: id }))) }
  // [feature:doccomments]
  else if (x < 0.67) {
    // Kommentare: anlegen, antworten, Antwort löschen, erledigen und wieder öffnen, Text ändern, löschen
    const all = K.commentsOf(doc), ids = Object.keys(all), id = ids[n(ids.length)], y = r(), replies = Object.keys(all[id]?.r ?? {})
    if (y < 0.35 || !id) { select(true); d.run(K.addComment('k' + mark, 'U', 'km' + mark)) }
    else if (y < 0.6) d.run(K.replyComment(id, 'a' + mark, 'U', 'kr' + mark))
    else if (y < 0.7) { if (replies.length) d.run(K.removeReply(id, replies[n(replies.length)])) }
    else if (y < 0.8) d.run(K.resolveComment(id, !all[id].done))
    else if (y < 0.88) d.run(K.editComment(id, 't' + mark, replies.length && r() < 0.3 ? replies[0] : undefined))
    else d.run(K.removeComment(id))
  }
  // [/feature:doccomments]
  else if (x < 0.82) {
    if (!calcs.length) return
    const id = calcs[n(calcs.length)], a = T.calcsOf(doc).get(id)!.attrs, sh = a.table.sheets[0].id, key = () => 'ABCD'[n(4)] + (1 + n(6)), z = C.sizeOf(a), y = r()
    if (y < 0.45) d.calc(id, [{ t: 'val', s: sh, c: { [key()]: r() < 0.2 ? null : { v: mark }, [key()]: { f: `SUM(${key()}:${key()})+${key()}` } } }])
    else if (y < 0.55) d.calc(id, [{ t: 'style', s: sh, c: { [key()]: { b: r() < 0.5, i: true } } }])
    else if (y < 0.75) { const row = r() < 0.6, at = n((row ? z.rows : z.cols) + 1); d.calc(id, [{ t: 'ins', s: sh, axis: row ? 'row' : 'col', at, n: 1 }], at === (row ? z.rows : z.cols) ? { [row ? 'rows' : 'cols']: at + 1 } : {}) }
    else if (y < 0.83) { const row = r() < 0.6; d.calc(id, [{ t: 'del', s: sh, axis: row ? 'row' : 'col', at: n(row ? z.rows : z.cols), n: 1 }]) }
    else if (y < 0.9) d.calc(id, [{ t: 'sort', s: sh, r: 0, c1: 0, c2: 2, from: [2, 0, 1] }])
    else if (y < 0.95) d.calc(id, [], { priv: [0, 1, 2].filter(() => r() < 0.4) })
    else d.calc(id, [], { lines: ['all', 'rows', 'none'][n(3)] })
  }
  else if (x < 0.94) d.run(undo)
  else d.run(redo)
}
describe('Dokument gemeinsam: Zufall', () => {
  const START = () => file(p('Ein Satz zum Anfang'), calc('calc1', { A1: { v: 1 }, A2: { v: 2 }, B2: { f: 'A1+A2' }, C3: { f: 'B2*2' } }, { priv: [1] }), N.paragraph.create(null, [schema.text('Wert '), field('calc1', 'B2'), schema.text(' Ende')]), N.bullet_list.create(null, [N.list_item.create(null, [p('eins')]), N.list_item.create(null, [p('zwei')])]))
  const rounds = Number(process.env.RUNDEN) || 12
  for (const [name, loss] of [['gutes Netz', 0], ['schlechtes Netz', 0.15]] as const) it(`gleicher Stand auf allen Geräten, ${name}`, async () => {
    let repairs = 0
    for (let seed = 1; seed <= rounds; seed++) {
      const r = rng(seed * 7 + (loss ? 1 : 0)), time = new Time(r), server = new Server(time, START(), loss), all: Device[] = []
      try {
        for (let i = 0; i < 3; i++) all.push(await join(time, server, 'U' + i))
        for (let k = 0; k < 60; k++) { step(all[Math.floor(r() * all.length)], r, seed * 1000 + k); if (r() < 0.6) await time.run(r() * 200); if (k === 30) all.push(await join(time, server, 'U0')) }
        server.loss = 0; all.forEach(d => d.c.retry()); await settle(time, server, all)
        for (const d of all) repairs += d.c.repairs
        // Alles Eigene zurück: bleibt gültig und überall gleich
        for (const d of all) for (let k = 0; k < 8; k++) d.run(undo)
        await settle(time, server, all)
      } catch (e) { (e as Error).message = `Lauf ${seed}: ${(e as Error).message}`; throw e } finally { all.forEach(d => d.c.close()) }
    }
    assert.equal(repairs, 0)
  })
})
