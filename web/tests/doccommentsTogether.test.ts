// [feature:doccomments]
// Kommentare beim gemeinsamen Bearbeiten: je Vorgang ein Schritt, der nur seinen Kommentar anfasst
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { rng, Server, Time } from './coedit.ts'
const dom = new JSDOM('')
Object.assign(globalThis, { DOMParser: dom.window.DOMParser, Node: dom.window.Node, document: dom.window.document })
const { EditorState, TextSelection } = await import('prosemirror-state')
const { history, undo, redo } = await import('prosemirror-history')
const { readDoc, writeDoc } = await import('../src/office/doc/format.ts')
const { schema } = await import('../src/office/doc/schema.ts')
const { changes, DOC_FORMAT, DocCollab, guard, STEP_FORMAT, tidyPlugins } = await import('../src/office/doc/together.ts')
const { Step, Transform } = await import('prosemirror-transform')
const { MAX_REPLIES } = await import('../src/office/comments.ts')
const K = await import('../src/office/doc/commentStore.ts')
type State = InstanceType<typeof EditorState>
type Doc = State['doc']

const N = schema.nodes, p = (t = '') => N.paragraph.create(null, t ? schema.text(t) : null)
const file = (...list: Doc[]) => writeDoc({ doc: schema.node('doc', null, list), files: {} })

class Device {
  state!: State; c: InstanceType<typeof DocCollab>; name = ''
  constructor(time: Time, server: Server, user: string) {
    this.c = new DocCollab({
      transport: server.net(user), path: 'x.dmdoc', clock: time, onChange: () => {}, onReplace: () => {},
      host: { state: () => this.state, dispatch: tr => this.dispatch(tr) },
      onLoad: doc => { this.state = EditorState.create({ doc, plugins: [history({ newGroupDelay: 0 }), ...tidyPlugins(), guard(() => this.c.canEdit), K.oneAnchor()] }) },
    })
  }
  dispatch = (tr: State['tr']) => { this.state = this.c.apply(this.state, tr) }
  get doc() { return this.state.doc }
  run(cmd: (s: State, d: (tr: State['tr']) => void) => boolean) { return cmd(this.state, this.dispatch) }
  select(from: number, to = from) { this.dispatch(this.state.tr.setSelection(TextSelection.create(this.doc, from, to))) }
  type(at: number, text: string) { this.dispatch(this.state.tr.insertText(text, at)) }
  get all() { return K.commentsOf(this.doc) }
  /** Kommentare mit ihrer Stelle im Text, wie die Liste sie zeigt */
  list() { const c = this.all; return K.anchorsOf(this.doc).filter(a => c[a.id]).map(a => `${a.text}: ${c[a.id].t}${c[a.id].done ? ' (erledigt)' : ''}${Object.values(c[a.id].r ?? {}).map(r => ' > ' + r.t).sort().join('')}`) }
  get confirmed() { return (this.c as any).confirmed as Doc }
}
const join = async (time: Time, server: Server, user: string) => {
  for (;;) { const d = new Device(time, server, user); let done = 0; d.c.start().then(() => { done = 1 }, e => { if (e.status || !/Netz/.test(e.message)) throw e; done = 2 }); await time.run(60_000, () => done > 0); if (done === 1) return d }
}
const settle = async (time: Time, server: Server, all: Device[]) => {
  assert.ok(await time.run(600_000, () => all.every(d => d.c.status === 'live' && !d.c.unsent && !d.c.unsaved && (d.c as any).seq === server.head)), 'kommt nicht zur Ruhe')
  for (const d of all) { d.doc.check(); assert.ok(d.doc.eq(all[0].doc), 'verschiedene Stände'); assert.ok(d.doc.eq(d.confirmed)) }
  assert.ok(readDoc(server.text).doc.eq(all[0].doc), 'Datei ist anders')
}
const two = async (text = file(p('Hallo Welt'), p('Zweiter Absatz')), seed = 1) => { const time = new Time(rng(seed)), server = new Server(time, text), a = await join(time, server, 'A'), b = await join(time, server, 'B'); await time.run(500); return { time, server, a, b, done: () => settle(time, server, [a, b]) } }

const cm = (id: string) => schema.marks.comment.create({ id })
const said = (id: string, t: string, x: object = {}) => ({ id, t, by: 'Anna', at: '2026-12-21T10:00:00.000Z', ...x })
/** „Hallo Welt“ mit Kommentar kalt1 auf „Hallo“, darunter ein zweiter Absatz */
const START = (x: object = {}) => writeDoc({ doc: schema.node('doc', { comments: { kalt1: said('kalt1', 'Alt', x) } }, [N.paragraph.create(null, [schema.text('Hallo', [cm('kalt1')]), schema.text(' Welt')]), p('Zweiter Absatz')]), files: {} })
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8]
const marksOf = (d: Doc) => { const out = new Set<string>(); d.descendants(n => { for (const m of n.marks) if (m.type === schema.marks.comment) out.add(m.attrs.id) }); return [...out].sort() }

describe('Kommentare gemeinsam: gleichzeitig', () => {
  it('zwei legen zugleich je einen Kommentar an: beide bleiben', async () => {
    for (const seed of SEEDS) {
      const { a, b, done } = await two(undefined, seed)
      a.select(1, 6); b.select(13, 20)
      assert.ok(a.run(K.addComment('von A', 'Anna', 'kaaaa'))); assert.ok(b.run(K.addComment('von B', 'Bea', 'kbbbb')))
      await done()
      assert.deepEqual(a.list(), ['Hallo: von A', 'Zweiter: von B'])
      assert.deepEqual([a.all.kaaaa.by, a.all.kbbbb.by], ['Anna', 'Bea'])
    }
  })
  it('zwei kommentieren zugleich denselben Text: beide bleiben, jeder mit seiner Stelle', async () => {
    for (const seed of SEEDS) {
      const { a, b, done } = await two(undefined, seed)
      a.select(1, 11); b.select(7, 11)
      a.run(K.addComment('alles', 'Anna', 'kaaaa')); b.run(K.addComment('nur Welt', 'Bea', 'kbbbb')); await done()
      assert.deepEqual(a.list(), ['Hallo Welt: alles', 'Welt: nur Welt'])
    }
  })
  it('zugleich antworten, erledigen und den Text ändern: alles gilt', async () => {
    for (const seed of SEEDS) {
      const { a, b, time, server, done } = await two(START(), seed), c = await join(time, server, 'C')
      a.run(K.replyComment('kalt1', 'Antwort A', 'Anna', 'kra01')); b.run(K.replyComment('kalt1', 'Antwort B', 'Bea', 'krb01')); c.run(K.resolveComment('kalt1', true)); a.run(K.editComment('kalt1', 'Neu gefasst'))
      await settle(time, server, [a, b, c])
      assert.deepEqual(b.list(), ['Hallo: Neu gefasst (erledigt) > Antwort A > Antwort B']); assert.equal(b.all.kalt1.by, 'Anna')
    }
  })
  it('löschen und zugleich antworten, erledigen oder ändern: gelöscht gilt, in jeder Reihenfolge', async () => {
    for (const seed of SEEDS) for (const other of [K.replyComment('kalt1', 'zu spät', 'Bea', 'krb01'), K.resolveComment('kalt1', true), K.editComment('kalt1', 'anders'), K.removeReply('kalt1', 'kr001')]) {
      const { a, b, done } = await two(START({ r: { kr001: { t: 'schon da' } } }), seed)
      a.run(K.removeComment('kalt1')); assert.ok(b.run(other)); await done()
      assert.deepEqual([a.list(), a.doc.attrs.comments, marksOf(a.doc)], [[], null, []])
      // Der andere hat nichts mehr zurückzunehmen; wer gelöscht hat, bekommt den Kommentar samt Stelle wieder
      b.run(undo); await done(); assert.equal(a.doc.attrs.comments, null)
      a.run(undo); await done(); assert.equal(b.list().length, 1); assert.ok(b.list()[0].startsWith('Hallo: '))
    }
  })
  it('zweimal löschen: einmal gelöscht, und nur einer nimmt es zurück', async () => {
    for (const seed of SEEDS) {
      const { a, b, done } = await two(START(), seed)
      a.run(K.removeComment('kalt1')); b.run(K.removeComment('kalt1')); await done()
      assert.deepEqual([a.doc.attrs.comments, marksOf(a.doc)], [null, []])
      a.run(undo); b.run(undo); await done()
      assert.deepEqual(a.list(), ['Hallo: Alt']); assert.deepEqual(marksOf(b.doc), ['kalt1'])
    }
  })
  it('erledigen und wieder öffnen, zwei Fassungen des Textes: Es gilt der Schritt, der später ankommt, überall derselbe', async () => {
    for (const seed of SEEDS) {
      const { a, b, done } = await two(START(), seed)
      a.run(K.resolveComment('kalt1', true)); a.run(K.editComment('kalt1', 'Fassung A')); b.run(K.editComment('kalt1', 'Fassung B')); await done()
      assert.ok(['Hallo: Fassung A (erledigt)', 'Hallo: Fassung B (erledigt)'].includes(a.list()[0]), a.list()[0])
      b.run(K.resolveComment('kalt1', false)); a.run(K.resolveComment('kalt1', true)); await done()
      assert.match(b.list()[0], /^Hallo: Fassung [AB]( \(erledigt\))?$/)
    }
  })
  it('zwei löschen zugleich dieselbe Antwort, einer antwortet daneben', async () => {
    const { a, b, done } = await two(START({ r: { kr001: { t: 'eins' }, kr002: { t: 'zwei' } } }))
    a.run(K.removeReply('kalt1', 'kr001')); b.run(K.removeReply('kalt1', 'kr001')); b.run(K.replyComment('kalt1', 'drei', 'Bea', 'kr003')); await done()
    assert.deepEqual(a.list(), ['Hallo: Alt > drei > zwei'])
  })
  it('der kommentierte Text wird zugleich gelöscht: kein Kommentar ohne Stelle; wird hineingeschrieben, wandert die Stelle mit', async () => {
    for (const seed of SEEDS) {
      const x = await two(undefined, seed)
      x.a.select(7, 11); x.a.run(K.addComment('zu Welt', 'Anna', 'kaaaa')); x.b.dispatch(x.b.state.tr.delete(6, 11)); await x.done()
      // Kam das Löschen zuerst an, gibt es den Kommentar nicht; sonst bleibt sein Eintrag für den Fall, dass der Text zurückkommt
      assert.deepEqual([x.a.list(), marksOf(x.a.doc), x.a.doc.firstChild!.textContent], [[], [], 'Hallo'])
      x.b.run(undo); await x.done(); assert.deepEqual(x.a.list(), x.a.doc.attrs.comments ? ['Welt: zu Welt'] : [])
      const y = await two(undefined, seed)
      y.a.select(1, 11); y.a.run(K.addComment('alles', 'Anna', 'kaaaa')); y.b.type(1, 'Na, '); await y.done()
      assert.equal(y.b.list()[0].replace('Na, ', ''), 'Hallo Welt: alles')
    }
  })
})

describe('Kommentare gemeinsam: keine Markierung ohne Kommentar', () => {
  it('einer löscht den Kommentar, der andere schreibt zugleich in den kommentierten Text: Der neue Text trägt keine Markierung, und zurückgenommen ist der Kommentar samt Antwort wieder da', async () => {
    for (const seed of [...SEEDS, 9, 10, 11, 12]) {
      const { a, b, done } = await two(START({ r: { kr001: { t: 'Antwort', by: 'Bea' } } }), seed)
      a.run(K.removeComment('kalt1')); b.type(3, 'XX'); await done()
      assert.deepEqual([a.doc.firstChild!.textContent, marksOf(a.doc), a.doc.attrs.comments], ['HaXXllo Welt', [], null], 'Startwert ' + seed)
      assert.ok(a.run(undo)); await done()
      assert.deepEqual([b.list(), marksOf(b.doc)], [['HaXXllo: Alt > Antwort'], ['kalt1']], 'Startwert ' + seed)
      assert.equal(a.c.repairs + b.c.repairs, 0)
    }
  })
  it('gleich nach dem Löschen zurückgenommen, bevor der andere aufgeräumt hat: Der Kommentar kommt wieder', async () => {
    for (const seed of SEEDS) {
      const { a, b, done } = await two(START(), seed)
      a.run(K.removeComment('kalt1')); b.type(3, 'XX'); a.run(undo); await done()
      assert.deepEqual([b.list().map(x => x.replace('XX', '')), marksOf(b.doc)], [['Hallo: Alt'], ['kalt1']], 'Startwert ' + seed)
    }
  })
  it('einer löscht den Kommentar, der andere holt zugleich gelöschten kommentierten Text zurück: ohne Markierung', async () => {
    for (const seed of SEEDS) {
      const { a, b, done } = await two(START(), seed)
      b.dispatch(b.state.tr.delete(3, 6)); await done(); assert.deepEqual(a.list(), ['Ha: Alt'])
      a.run(K.removeComment('kalt1')); b.run(undo); await done()
      assert.deepEqual([a.doc.firstChild!.textContent, marksOf(a.doc), a.doc.attrs.comments], ['Hallo Welt', [], null], 'Startwert ' + seed)
      // Der Kommentar kommt an der Stelle wieder, die er beim Löschen hatte: mit oder ohne den zurückgeholten Text
      a.run(undo); await done(); assert.match(b.list().join(), /^Ha(llo)?: Alt$/); assert.deepEqual(marksOf(b.doc), ['kalt1'])
    }
  })
  it('Markierungen, deren Liste erst noch kommt, bleiben stehen: Aufgeräumt wird nur, wo eigene Schritte den Text geändert haben', async () => {
    const { a, b, server, done } = await two()
    server.steps.push({ seq: server.head + 1, user: 'X', key: 'x:1', data: JSON.stringify({ s: [{ stepType: 'addMark', mark: { type: 'comment', attrs: { id: 'kspat' } }, from: 1, to: 6 }] }) })
    server.ring(); b.type(15, '!'); await done()
    assert.deepEqual(marksOf(a.doc), ['kspat'])
    server.steps.push({ seq: server.head + 1, user: 'X', key: 'x:2', data: JSON.stringify({ s: [{ stepType: 'dmComment', k: 'add', id: 'kspat', c: { id: 'kspat', t: 'spät' }, at: [] }] }) })
    server.ring(); b.type(15, '!'); await done()
    assert.deepEqual(a.list(), ['Hallo: spät'])
  })
})

describe('Kommentare gemeinsam: Rückgängig nimmt nur Eigenes zurück', () => {
  it('Anlegen: ohne fremde Antwort fällt der Kommentar weg und kommt mit Wiederholen zurück', async () => {
    const { a, b, done } = await two()
    a.select(1, 6); a.run(K.addComment('von A', 'Anna', 'kaaaa')); await done(); assert.equal(b.list().length, 1)
    a.run(undo); await done(); assert.deepEqual([b.doc.attrs.comments, marksOf(b.doc)], [null, []])
    a.run(redo); await done(); assert.deepEqual(b.list(), ['Hallo: von A'])
  })
  it('Anlegen: Hat ein anderer geantwortet, bleibt der Kommentar samt Antwort stehen', async () => {
    for (const seed of SEEDS) for (const wait of [true, false]) {
      const { a, b, done } = await two(undefined, seed)
      a.select(1, 6); a.run(K.addComment('von A', 'Anna', 'kaaaa')); await done()
      b.run(K.replyComment('kaaaa', 'von B', 'Bea', 'krb01')); if (wait) await done()
      a.run(undo); await done()
      // Zugleich und zuerst angekommen gilt das Zurücknehmen: Dann gab es den Kommentar für die Antwort nicht mehr
      if (wait || a.list().length) assert.deepEqual([a.list(), marksOf(a.doc)], [['Hallo: von A > von B'], ['kaaaa']]); else assert.deepEqual([a.doc.attrs.comments, marksOf(a.doc)], [null, []])
    }
  })
  it('Antwort, Erledigen und Ändern: Was ein anderer daneben oder danach getan hat, bleibt', async () => {
    const { a, b, done } = await two(START())
    a.run(K.replyComment('kalt1', 'von A', 'Anna', 'kra01')); await done(); b.run(K.replyComment('kalt1', 'von B', 'Bea', 'krb01')); await done()
    a.run(undo); await done(); assert.deepEqual(b.list(), ['Hallo: Alt > von B'])
    // A erledigt, B öffnet wieder: Rückgängig bei A ändert daran nichts mehr, Rückgängig bei B stellt „erledigt“ wieder her
    a.run(K.resolveComment('kalt1', true)); await done(); b.run(K.resolveComment('kalt1', false)); await done()
    a.run(undo); await done(); assert.ok(!b.all.kalt1.done); assert.deepEqual(b.list(), ['Hallo: Alt > von B'])
    b.run(undo); await done(); assert.equal(a.all.kalt1.done, true); b.run(redo); await done(); assert.ok(!a.all.kalt1.done)
    // A ändert den Text, B danach auch und erledigt: Rückgängig bei A lässt beides
    a.run(K.editComment('kalt1', 'Fassung A')); await done(); b.run(K.editComment('kalt1', 'Fassung B')); await done()
    a.run(undo); await done(); assert.equal(b.all.kalt1.t, 'Fassung B')
    b.run(undo); await done(); assert.equal(a.all.kalt1.t, 'Fassung A'); a.run(redo); await done(); assert.equal(a.all.kalt1.t, 'Fassung A')
  })
  it('Löschen: zurückgenommen steht der Kommentar mit den Antworten der anderen wieder da; noch einmal gelöscht wird nur, solange keiner neu geantwortet hat', async () => {
    const { a, b, done } = await two(START())
    b.run(K.replyComment('kalt1', 'von B', 'Bea', 'krb01')); await done()
    a.run(K.removeComment('kalt1')); await done(); assert.equal(b.doc.attrs.comments, null)
    a.run(undo); await done(); assert.deepEqual([b.list(), marksOf(b.doc)], [['Hallo: Alt > von B'], ['kalt1']])
    a.run(redo); await done(); assert.equal(b.doc.attrs.comments, null); a.run(undo); await done()
    b.run(K.replyComment('kalt1', 'noch eine', 'Bea', 'krb02')); await done()
    a.run(redo); await done(); assert.deepEqual(b.list(), ['Hallo: Alt > noch eine > von B'])
  })
})

describe('Kommentare: der Schritt', () => {
  const doc0 = () => readDoc(START({ r: { kr001: { t: 'eins', by: 'Bea' } } })).doc
  const step = (a: object) => Step.fromJSON(schema, { stepType: 'dmComment', ...a })
  it('jeder Vorgang lässt sich genau zurücknehmen und übersteht das Senden', () => {
    // Zwei Kommentare am selben Text, der frühere davor
    const both = schema.node('doc', { comments: { kalt1: said('kalt1', 'Alt'), kzwei: said('kzwei', 'Zwei', { done: true }) } }, [N.paragraph.create(null, [schema.text('Ha', [cm('kalt1')]), schema.text('llo', [cm('kalt1'), cm('kzwei')]), schema.text(' Welt', [cm('kzwei')])]), p('Ende')])
    const loose = (d: Doc) => schema.node('doc', { comments: d.attrs.comments.kzwei ? { kzwei: d.attrs.comments.kzwei } : null }, d.content)
    const list: [Doc, object][] = [
      [doc0(), { k: 'add', id: 'kneu1', c: said('kneu1', 'Neu'), at: [[7, 11], [13, 16]] }], [doc0(), { k: 'add', id: 'kneu1', c: said('kneu1', 'Neu', { r: { kr009: { t: 'x' } } }), at: [] }], [doc0(), { k: 'add', id: 'kneu1', c: said('kneu1', 'Neu'), at: [[3, 9]] }],
      [doc0(), { k: 'rm', id: 'kalt1' }], [doc0(), { k: 'rm', id: 'kalt1', e: true }], [doc0(), { k: 'rm', id: 'kalt1', r: ['kr001', 'kr002'] }], [both, { k: 'rm', id: 'kalt1' }], [both, { k: 'rm', id: 'kzwei' }],
      [doc0(), { k: 'reply', id: 'kalt1', rid: 'kr002', r: { t: 'zwei', by: 'Anna', at: '2026-12-22T10:00:00.000Z' } }], [doc0(), { k: 'unreply', id: 'kalt1', rid: 'kr001' }],
      [doc0(), { k: 'set', id: 'kalt1', done: true }], [doc0(), { k: 'set', id: 'kalt1', done: false }], [both, { k: 'set', id: 'kzwei', done: false, t: 'Anders' }], [doc0(), { k: 'set', id: 'kalt1', rid: 'kr001', t: 'geändert' }],
      [doc0(), { k: 'set', id: 'kalt1', t: 'nur wenn', done: true, was: { t: 'Alt', done: true } }],
      // Markierung ohne Eintrag: wegnehmen, und anlegen über sie hinweg
      [loose(doc0()), { k: 'stray', id: 'kalt1' }], [loose(both), { k: 'stray', id: 'kalt1' }], [loose(doc0()), { k: 'add', id: 'kalt1', c: said('kalt1', 'Wieder'), at: [[3, 9]] }], [loose(both), { k: 'add', id: 'kalt1', c: said('kalt1', 'Wieder'), at: [[1, 4, 0]] }],
    ]
    for (const [doc, a] of list) {
      const s = step(a), sent = Step.fromJSON(schema, JSON.parse(JSON.stringify(s.toJSON()))), r = sent.apply(doc)
      assert.ok(r.doc, JSON.stringify(a) + r.failed); r.doc.check(); assert.deepEqual(sent.toJSON(), s.toJSON())
      const inv = Step.fromJSON(schema, JSON.parse(JSON.stringify(s.invert(doc).toJSON()))), back = inv.apply(r.doc).doc
      assert.ok(back && back.eq(doc), 'nicht genau zurück: ' + JSON.stringify(a))
      const again = inv.invert(r.doc).apply(back).doc; assert.ok(again && again.eq(r.doc), 'nicht genau wiederholt: ' + JSON.stringify(a))
      assert.equal(JSON.stringify(s.getMap()), JSON.stringify(Step.fromJSON(schema, { stepType: 'docAttr', attr: 'page', value: null }).getMap()))
    }
    assert.equal(K.commentsOf(step(list[14][1]).apply(doc0()).doc!).kalt1.done, undefined, 'nur die Angabe, die noch den genannten Wert hat')
  })
  it('was nicht mehr gilt, scheitert', () => {
    const d = doc0(), full = schema.node('doc', { comments: { kalt1: said('kalt1', 'Alt', { r: Object.fromEntries(Array.from({ length: MAX_REPLIES }, (_, i) => ['kr' + String(i).padStart(4, '0'), { t: 'x' }])) }) } }, d.content)
    const many = schema.node('doc', { comments: Object.fromEntries(Array.from({ length: K.MAX_DOC_COMMENTS }, (_, i) => ['kc' + String(i).padStart(4, '0'), { id: 'kc' + String(i).padStart(4, '0'), t: 'x' }])) }, d.content)
    for (const [doc, a] of [
      [d, { k: 'add', id: 'kalt1', c: said('kalt1', 'x'), at: [[7, 9]] }], [d, { k: 'add', id: 'kneu1', c: said('kneu1', 'x'), at: [[7, 999]] }], [d, { k: 'add', id: 'kneu1', c: said('kneu1', 'x'), at: [[11, 13]] }], [many, { k: 'add', id: 'kneu1', c: said('kneu1', 'x'), at: [[7, 9]] }],
      [d, { k: 'rm', id: 'kfehl' }], [d, { k: 'rm', id: 'kalt1', r: [] }], [d, { k: 'rm', id: 'kalt1', lost: true }], [d, { k: 'reply', id: 'kfehl', rid: 'kr002', r: { t: 'x' } }], [d, { k: 'reply', id: 'kalt1', rid: 'kr001', r: { t: 'x' } }],
      [full, { k: 'reply', id: 'kalt1', rid: 'krneu', r: { t: 'x' } }], [d, { k: 'unreply', id: 'kalt1', rid: 'kr002' }], [d, { k: 'set', id: 'kfehl', done: true }], [d, { k: 'set', id: 'kalt1', rid: 'kr002', t: 'x' }], [d, { k: 'set', id: 'kalt1', t: 'x', was: { t: 'Anders' } }],
    ] as [Doc, object][]) assert.ok(step(a).apply(doc).failed, JSON.stringify(a))
    // Eine Markierung mit der Kennung ohne Eintrag: Ein Kommentar mit eigener Stelle steht danach nur dort, einer ohne lässt den Text, wie er ist
    const loose = schema.node('doc', null, d.content), put = step({ k: 'add', id: 'kalt1', c: said('kalt1', 'x'), at: [[7, 9]] }).apply(loose).doc!
    assert.deepEqual(K.spansOf(put, 'kalt1'), [[7, 9]]); assert.deepEqual(K.spansOf(loose, 'kalt1'), [[1, 6]])
    // Aufräumen gilt nur ohne Eintrag und nur, solange es etwas wegzunehmen gibt
    for (const [doc, a] of [[d, { k: 'stray', id: 'kalt1' }], [schema.node('doc', null, [p('leer')]), { k: 'stray', id: 'kalt1' }], [loose, { k: 'stray', id: 'kalt1', at: [[7, 9]] }], [d, { k: 'stray', id: 'kalt1', at: [[7, 9]] }], [schema.node('doc', null, [p('leer')]), { k: 'stray', id: 'kalt1', at: [[2, 99]] }], [d, { k: 'rm', id: 'kalt1', back: [[2, 99]] }]] as [Doc, object][]) assert.ok(step(a).apply(doc).failed, JSON.stringify(a))
    assert.ok(step({ k: 'add', id: 'kalt1', c: said('kalt1', 'x'), at: [] }).apply(loose).doc!.eq(d.type.create({ comments: { kalt1: said('kalt1', 'x') } }, d.content)))
  })
  it('Ungültiges wird nicht gelesen: Grenzen für Länge und Anzahl, kein Schritt ändert Verfasser oder Zeitpunkt eines vorhandenen Beitrags', () => {
    const c = said('kneu1', 'x'), long = 'x'.repeat(32768)
    for (const a of [
      { k: 'add', id: 'k!', c, at: [] }, { k: 'add', id: 'kneu1', c: said('kzwei', 'x'), at: [] }, { k: 'add', id: 'kneu1', c: said('kneu1', long), at: [] }, { k: 'add', id: 'kneu1', c: said('kneu1', 'x', { by: 'n'.repeat(201) }), at: [] }, { k: 'add', id: 'kneu1', c, at: [[5, 5]] },
      { k: 'add', id: 'kneu1', c, at: [[-1, 5]] }, { k: 'add', id: 'kneu1', c, at: [[1.5, 5]] }, { k: 'add', id: 'kneu1', c, at: Array.from({ length: 2001 }, () => [1, 2]) }, { k: 'add', id: 'kneu1', c, at: 'x' }, { k: 'add', id: 'kneu1', c },
      { k: 'add', id: 'kneu1', c: said('kneu1', 'x', { r: Object.fromEntries(Array.from({ length: MAX_REPLIES + 1 }, (_, i) => ['kr' + String(i).padStart(4, '0'), { t: 'x' }])) }), at: [] }, { k: 'add', id: 'kneu1', c, at: [], mehr: 1 },
      // Stellen in der Reihenfolge des Textes und ohne Überdeckung
      { k: 'add', id: 'kneu1', c, at: [[1, 5], [4, 8]] }, { k: 'add', id: 'kneu1', c, at: [[6, 8], [1, 5]] }, { k: 'add', id: 'kneu1', c, at: [[1, 5, 0], [1, 5, 0]] }, { k: 'add', id: 'kneu1', c, at: [[1, 5, 500]] }, { k: 'add', id: 'kneu1', c, at: Array.from({ length: 2000 }, () => [0, 900, 0]) },
      { k: 'stray', id: 'kalt1', at: [] }, { k: 'stray', id: 'kalt1', at: [[1, 5], [4, 8]] }, { k: 'stray', id: 'kalt1', c }, { k: 'rm', id: 'kalt1', back: [] }, { k: 'rm', id: 'kalt1', back: [[1, 5], [1, 5]] }, { k: 'rm', id: 'kalt1', e: true, back: [[1, 5]] },
      { k: 'rm', id: 'kalt1', e: 1 }, { k: 'rm', id: 'kalt1', r: ['!'] }, { k: 'rm', id: 'kalt1', lost: false }, { k: 'reply', id: 'kalt1', rid: '!', r: { t: 'x' } }, { k: 'reply', id: 'kalt1', rid: 'kr002', r: { t: long } }, { k: 'reply', id: 'kalt1', rid: 'kr002', r: 'x' }, { k: 'reply', id: 'kalt1', rid: 'kr002' },
      { k: 'unreply', id: 'kalt1' }, { k: 'set', id: 'kalt1' }, { k: 'set', id: 'kalt1', t: long }, { k: 'set', id: 'kalt1', done: 1 }, { k: 'set', id: 'kalt1', rid: 'kr001', done: true }, { k: 'set', id: 'kalt1', t: 'x', by: 'Fremd' }, { k: 'set', id: 'kalt1', t: 'x', at: '2020-01-01T00:00:00Z' },
      { k: 'set', id: 'kalt1', t: 'x', was: { by: 'x' } }, { k: 'set', id: 'kalt1', t: 'x', was: 'x' }, { k: 'gibtsnicht', id: 'kalt1' }, { id: 'kalt1' }, { k: 'add', id: 'kneu1', c: { ...c, fremd: 1 }, at: [] }, { k: 'add', id: 'kneu1', c: { ...c, at: 'gestern' }, at: [] },
      ...[{ done: true }, { id: 'kanders' }, { r: { kr003: { t: 'y' } } }, { fremd: 1 }, { by: 5 }, { at: 'nie' }].map(x => ({ k: 'reply', id: 'kalt1', rid: 'kr002', r: { t: 'x', by: 'Bea', ...x } })),
    ]) assert.throws(() => step(a), /dmComment/, JSON.stringify(a).slice(0, 120))
  })
  it('der größte zulässige Schritt kostet einen Durchgang durch das Dokument: 2000 Stellen, jede zwischen anderen Kommentaren', () => {
    const blocks = Array.from({ length: 2000 }, (_, i) => N.paragraph.create(null, [schema.text('Wort ' + i + ' ', [cm('kalt1')]), schema.text('fett', [cm('kalt1'), schema.marks.bold.create()]), schema.text(' Rest', [cm('kalt1')])]))
    const doc = schema.node('doc', { comments: { kalt1: said('kalt1', 'x') } }, blocks), at: number[][] = []
    doc.forEach((n, pos) => at.push([pos + 1, pos + n.nodeSize - 1, 0]))
    const next = step({ k: 'add', id: 'kneu1', c: said('kneu1', 'x'), at }).apply(doc).doc!
    next.check(); assert.equal(next.textContent, doc.textContent); assert.deepEqual(K.spansOf(next, 'kneu1'), [[1, doc.content.size - 1, 0]])
    next.descendants(n => { if (n.isText) assert.deepEqual(n.marks.filter(m => m.type === schema.marks.comment).map(m => m.attrs.id), ['kneu1', 'kalt1']) })
    assert.ok(step({ k: 'rm', id: 'kneu1' }).apply(next).doc!.eq(doc))
  })
  it('ungültige und unpassende Schritte fallen auf jedem Gerät weg, gültige daneben kommen an', async () => {
    const { a, b, server, done } = await two(START())
    server.steps.push({ seq: server.head + 1, user: 'X', key: 'x:1', data: JSON.stringify({ s: [{ stepType: 'dmComment', k: 'set', id: 'kalt1', t: 'x', by: 'Fremd' }, { stepType: 'dmComment', k: 'reply', id: 'kfehl', rid: 'kr001', r: { t: 'ins Leere' } },
      { stepType: 'dmComment', k: 'add', id: 'kneu1', c: { id: 'kneu1', t: 'von X', by: 'X' }, at: [[13, 20]] }, { stepType: 'dmComment', k: 'add', id: 'kneu1', c: { id: 'kneu1', t: 'doppelt' }, at: [[1, 3]] }, { stepType: 'dmComment', k: 'reply', id: 'kalt1', rid: 'kr001', r: { t: 'gut' } }] }) })
    server.ring(); a.type(1, '!'); await done()
    assert.deepEqual(b.list(), ['Hallo: Alt > gut', 'Zweiter: von X']); assert.equal(b.all.kalt1.by, 'Anna')
  })
  it('Anlegen räumt Kommentare ohne Stelle weg, aber nur, solange ihre Stelle wirklich fehlt', async () => {
    const { a, b, done } = await two(START())
    b.dispatch(b.state.tr.delete(1, 6)); await done(); assert.equal(Object.keys(a.all).length, 1)
    // Zugleich holt B den Text zurück: Der Kommentar bleibt
    a.select(2, 5); a.run(K.addComment('neu', 'Anna', 'kaaaa')); b.run(undo); await done()
    assert.deepEqual(a.list().sort(), ['Hallo: Alt', 'Wel: neu'])
    b.dispatch(b.state.tr.delete(1, 6)); await done(); a.run(K.removeComment('kaaaa')); a.select(2, 5); a.run(K.addComment('wieder', 'Anna', 'kbbbb')); await done()
    assert.deepEqual(Object.keys(b.all), ['kbbbb'])
    a.run(undo); await done(); assert.deepEqual(Object.keys(b.all), ['kalt1'], 'zurückgenommen ist auch das Aufräumen')
  })
  it('der Unterschied zweier Stände nennt jeden Kommentar einzeln', () => {
    const from = doc0(), to = schema.node('doc', { comments: { kalt1: said('kalt1', 'Neu', { done: true, r: { kr002: { t: 'zwei' } } }), kneu1: said('kneu1', 'dazu') } }, from.content)
    for (const [x, y] of [[from, to], [to, from], [schema.node('doc', null, from.content), to], [to, schema.node('doc', null, from.content)]]) {
      const list = changes(x, y), tr = new Transform(x)
      for (const s of list) tr.step(s)
      assert.ok(tr.doc.eq(y)); assert.ok(list.every(s => (s.toJSON() as any).stepType === 'dmComment'), JSON.stringify(list))
      for (let i = list.length - 1; i >= 0; i--) tr.step(list[i].invert(tr.docs[i])); assert.ok(tr.doc.eq(x))
    }
  })
})

describe('Kommentare: Dateien und Nummer', () => {
  it('eine Datei älterer Form öffnet unverändert und wird Byte für Byte gleich geschrieben', () => {
    const old = START({ done: true, r: { kr001: { t: 'eins', by: 'Bea', at: '2026-12-21T11:00:00.000Z' } } }), d = readDoc(old)
    assert.equal(writeDoc(d), old); assert.equal(JSON.parse(old).version, 1)
    // Auch nach einem Vorgang und seiner Rücknahme
    let s = EditorState.create({ doc: d.doc, plugins: [history()] })
    K.replyComment('kalt1', 'x', 'A', 'kr002')(s, tr => { s = s.apply(tr) }); assert.notEqual(writeDoc({ doc: s.doc, files: {} }), old); assert.equal(JSON.parse(writeDoc({ doc: s.doc, files: {} })).version, 1)
    undo(s, tr => { s = s.apply(tr) }); assert.equal(writeDoc({ doc: s.doc, files: {} }), old)
  })
  it('die Schritte tragen eine eigene, höhere Nummer', () => {
    // Innerhalb eines Stands hat jede Zusammenstellung der Teile ihre eigene Nummer: Ohne die Teile über den Kommentaren ist es dmdoc/11, mit ihnen mehr
    const doc = Number(DOC_FORMAT.slice(6)), own = Number(STEP_FORMAT.slice(6))
    assert.match(STEP_FORMAT, /^dmdoc\/\d+$/); assert.equal(own, doc + 10); assert.ok(own >= 11)
  })
})

describe('Kommentare gemeinsam: Zufall zu dritt', () => {
  const rounds = Number(process.env.RUNDEN) || 400
  it(`gleicher Stand auf allen Geräten; ohne Löschen und Rückgängig geht kein Kommentar und keine Antwort verloren (${rounds} Startwerte)`, async () => {
    let repairs = 0, made = 0, said = 0
    for (let seed = 1; seed <= rounds; seed++) {
      // Gerade Startwerte: nur Vorgänge, die nichts wegnehmen. Jeder dritte mit schlechtem Netz.
      const keep = seed % 2 === 0, r = rng(seed * 13), time = new Time(r), server = new Server(time, START(), seed % 3 ? 0 : 0.15), all: Device[] = []
      const adds = new Map<string, string>(), replies: [string, string][] = [], n = (k: number) => Math.floor(r() * k)
      const act = (d: Device, mark: number) => {
        const size = d.doc.content.size, spot = () => TextSelection.near(d.doc.resolve(n(size + 1))), ids = Object.keys(d.all), id = ids[n(ids.length)], x = r(), own = id ? Object.keys(d.all[id].r ?? {}) : []
        const select = () => { const a = spot(), b = TextSelection.near(d.doc.resolve(Math.min(size, a.from + 1 + n(10)))); d.dispatch(d.state.tr.setSelection(TextSelection.between(a.$from, b.$to))) }
        if (x < 0.25) { select(); if (d.run(K.addComment('k' + mark, d.name, 'km' + mark))) adds.set('km' + mark, d.name) }
        else if (x < 0.45) { if (id && d.run(K.replyComment(id, 'a' + mark, d.name, 'kr' + mark))) replies.push([id, 'kr' + mark]) }
        else if (x < 0.53) { if (id) d.run(K.resolveComment(id, !d.all[id].done)) }
        else if (x < 0.6) { if (id) d.run(K.editComment(id, 't' + mark, own.length && r() < 0.4 ? own[n(own.length)] : undefined)) }
        else if (x < 0.75) { const a = spot(); if (a.$from.parent.inlineContent) d.type(a.from, 'w' + mark + ' ') }
        else if (x < 0.8) { if (!keep) { select(); d.dispatch(d.state.tr.deleteSelection()) } }
        else if (keep) return
        else if (x < 0.85) { if (id && own.length) d.run(K.removeReply(id, own[n(own.length)])) }
        else if (x < 0.9) { if (id) d.run(K.removeComment(id)) }
        else if (x < 0.97) d.run(undo)
        else d.run(redo)
      }
      try {
        for (let i = 0; i < 3; i++) { all.push(await join(time, server, 'U' + i)); all[i].name = 'U' + i }
        for (let k = 0; k < 50; k++) { act(all[n(3)], seed * 1000 + k); if (r() < 0.5) await time.run(r() * 200) }
        server.loss = 0; all.forEach(d => d.c.retry()); await settle(time, server, all)
        const d = all[0], c = d.all
        assert.ok(K.okComments(d.doc.attrs.comments))
        assert.deepEqual(marksOf(d.doc).filter(id => !c[id]), [], 'Markierung ohne Kommentar')
        for (const x of all) repairs += x.c.repairs
        if (keep) {
          assert.deepEqual([...adds.keys()].filter(id => !c[id]), [], 'Kommentar fehlt')
          for (const [id, rid] of replies) assert.ok(c[id].r?.[rid], 'Antwort fehlt'); for (const [id, by] of adds) assert.equal(c[id].by, by, 'Verfasser')
          made += adds.size; said += replies.length
        } else { for (const x of all) for (let k = 0; k < 8; k++) x.run(undo); await settle(time, server, all) }
      } catch (e) { (e as Error).message = `Lauf ${seed}: ${(e as Error).message}`; throw e } finally { all.forEach(d => d.c.close()) }
    }
    assert.equal(repairs, 0); assert.ok(made > rounds * 2 && said > rounds * 2, `zu wenig geprüft: ${made} Kommentare, ${said} Antworten`)
  })
})
// [/feature:doccomments]
