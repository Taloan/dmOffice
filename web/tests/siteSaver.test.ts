import { test } from 'node:test'
import assert from 'node:assert/strict'
import { siteSaver } from '../src/settings/siteSaver.ts'
import type { AliasSite, AliasState } from '../src/mail/AliasDialog.tsx'

const site = (domain: string, more: Partial<AliasSite> = {}) => ({ domain, account: 'a', accept: 'all', inbox: false, replyFrom: null, folder: null, ...more }) as AliasSite
const state = (sites: AliasSite[]) => ({ sites }) as AliasState
const later = <T,>() => { let ok!: (v: T) => void, no!: (e: unknown) => void; const p = new Promise<T>((a, b) => { ok = a; no = b }); return { p, ok, no } }
const turn = () => new Promise(r => setTimeout(r, 0))
const set = (domain: string, c: Partial<AliasSite>) => (l: AliasSite[]) => l.map(d => d.domain === domain ? { ...d, ...c } : d)

/** Server, dessen Antworten der Test einzeln freigibt. */
function setUp() {
  const x = { server: [site('eins.de'), site('zwei.de')], shown: null as AliasSite[] | null, fails: 0, saved: 0, puts: [] as { list: AliasSite[]; d: ReturnType<typeof later<AliasState>> }[], gets: [] as ReturnType<typeof later<AliasState>>[] }
  const s = siteSaver({
    get: () => { const d = later<AliasState>(); x.gets.push(d); return d.p },
    put: list => { const d = later<AliasState>(); x.puts.push({ list, d }); return d.p },
    list: st => st.sites!, show: st => { x.shown = st.sites! }, fail: () => { x.fails++ }, saved: () => { x.saved++ },
  })
  const accept = async (i: number) => { x.server = x.puts[i].list; x.puts[i].d.ok(state(x.server)); await turn() }
  const answer = async (i: number, sites = x.server) => { x.gets[i].ok(state(sites)); await turn() }
  return { x, s, accept, answer }
}

test('Zwei schnelle Änderungen: nacheinander, keine geht verloren', async () => {
  const { x, s, accept, answer } = setUp()
  void s.load(); await answer(0)
  const a = s.save(set('eins.de', { folder: 'Neu ' })), b = s.save(set('eins.de', { inbox: true }))
  await turn()
  // Beide sind sofort zu sehen, die zweite wartet auf die erste
  assert.deepEqual([x.shown![0].folder, x.shown![0].inbox, x.puts.length], ['Neu ', true, 1])
  // Der Server bringt den Wert in seine Schreibweise; darauf baut die zweite Änderung auf
  x.server = [site('eins.de', { folder: 'Neu' }), site('zwei.de')]; x.puts[0].d.ok(state(x.server)); await turn()
  assert.deepEqual([x.puts[1].list[0].folder, x.puts[1].list[0].inbox, x.shown![0].inbox], ['Neu', true, true])
  await accept(1)
  assert.deepEqual([await a, await b, x.saved, x.fails], [true, true, 2, 0])
  assert.deepEqual([x.shown![0].folder, x.shown![0].inbox], ['Neu', true])
})

test('Abgelehnt oder ohne Verbindung: Die Änderung ist nicht mehr zu sehen, die nächste gilt trotzdem', async () => {
  const { x, s, accept } = setUp()
  void s.load(); x.gets[0].ok(state(x.server)); await turn()
  const a = s.save(set('eins.de', { replyFrom: 'a@eins.de' })), b = s.save(set('zwei.de', { inbox: true }))
  await turn(); x.puts[0].d.no(new Error('offline')); await turn()
  assert.deepEqual([x.shown![0].replyFrom, x.shown![1].inbox, x.fails], [null, true, 1])
  assert.equal(x.puts[1].list[0].replyFrom, null)
  await accept(1); assert.deepEqual([await a, await b], [false, true])
  // Letzte Änderung gescheitert und auch das Laden danach: Der bestätigte Stand bleibt stehen, gemeldet wird nur einmal
  const c = s.save(set('eins.de', { replyFrom: 'a@eins.de' })); await turn()
  assert.equal(x.shown![0].replyFrom, 'a@eins.de')
  x.puts[2].d.no(new Error('offline')); await turn(); x.gets.at(-1)!.no(new Error('offline')); await turn()
  assert.equal(await c, false); assert.deepEqual([x.shown![0].replyFrom, x.shown![1].inbox, x.fails], [null, true, 2])
})

test('Laden während des Speicherns zeigt keinen alten Stand', async () => {
  const { x, s, accept, answer } = setUp(), old = x.server
  void s.load(); await answer(0)
  // Antwort trifft während des Speicherns ein: danach neu laden
  void s.load(); void s.save(set('eins.de', { inbox: true })); await turn(); await answer(1, old)
  assert.equal(x.shown![0].inbox, true)
  await accept(0); assert.equal(x.gets.length, 3); await answer(2); assert.equal(x.shown![0].inbox, true)
  // Antwort trifft nach dem Speichern ein, gefragt wurde davor
  const before = x.server
  void s.load(); void s.save(set('zwei.de', { inbox: true })); await turn(); await accept(1); await answer(3, before)
  assert.equal(x.shown![1].inbox, true); assert.equal(x.gets.length, 5)
  await answer(4); assert.equal(x.shown![1].inbox, true)
})

test('Vor dem ersten Laden wird nichts gespeichert', async () => {
  const { x, s } = setUp()
  assert.equal(await s.save(() => []), false); assert.equal(x.puts.length, 0)
})
