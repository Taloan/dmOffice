// Finanzfunktionen und Datenbankfunktionen. Vorzeichen wie in Excel: Einzahlungen negativ, Auszahlungen positiv.
import { criterion, type Ctx, type Def, fail, type Res } from './evaluate.ts'
import { isError, type Value } from './formula.ts'
import { reduceBy } from './functionsStat.ts'

const def = (args: string, min: number, max: number, fn: Def['fn']): Def => ({ args, min, max, fn })
const nums = (min: number, max: number, fn: (n: number[], given: number) => number): Def => def('s', min, max, (a, c) => fn(Array.from({ length: max }, (_, i) => c.num(a[i])), a.length))
const bad = (ok: boolean, err = '#NUM!') => { if (!ok) throw fail(err) }
const sum = (a: number[]) => { let s = 0; for (const x of a) s += x; return s }

/** Wert einer Zahlungsreihe am Ende der Laufzeit (0, wenn alles aufgeht); due 1: Zahlung am Anfang der Periode */
const balance = (r: number, n: number, pmt: number, pv: number, due: number) => { if (!r) return pv + pmt * n; const g = Math.expm1(n * Math.log1p(r)); return pv * (1 + g) + pmt * (1 + r * due) * g / r }
const payment = (r: number, n: number, pv: number, fv: number, due: number) => { bad(n !== 0); if (!r) return -(pv + fv) / n; const g = Math.expm1(n * Math.log1p(r)); return -r * (pv * (1 + g) + fv) / ((1 + r * due) * g) }
const interest = (r: number, per: number, n: number, pv: number, fv: number, due: number) => {
  bad(per >= 1 && per < n + 1)
  const pmt = payment(r, n, pv, fv, due)
  if (per === 1) return due ? 0 : -pv * r
  return (due ? -balance(r, per - 2, pmt, pv, 1) - pmt : -balance(r, per - 1, pmt, pv, 0)) * r
}
const total = (part: 'interest' | 'principal'): Def => nums(6, 6, ([r, n, pv, from, to, due]) => {
  bad(r > 0 && n > 0 && pv > 0 && from >= 1 && to >= from && to <= n && (due === 0 || due === 1)); bad(to - from < 100_000)
  let s = 0
  for (let i = Math.ceil(from); i <= to; i++) { const z = interest(r, i, n, pv, 0, due); s += part === 'interest' ? z : payment(r, n, pv, 0, due) - z }
  return s
})
const npv = (r: number, flow: number[]) => { let s = 0, q = 1; for (const x of flow) s += x / (q *= 1 + r); return s }
/** Nullstelle: Newton ab der Schätzung, sonst Vorzeichenwechsel suchen und halbieren */
function solve(f: (r: number) => number, guess: number, scale: number): number {
  const ok = (r: number) => r > -1 && Math.abs(f(r)) <= 1e-7 * Math.max(1, scale)
  let x = guess
  for (let i = 0; i < 60; i++) {
    const y = f(x), h = 1e-6 * Math.max(1, Math.abs(x)), d = (f(x + h) - f(x - h)) / (2 * h), z = x - y / d
    if (!Number.isFinite(z)) break
    const next = z <= -1 ? (x - 1) / 2 : z
    if (Math.abs(next - x) < 1e-13 * Math.max(1, Math.abs(x))) { if (ok(next)) return next; break }
    x = next
  }
  if (ok(x)) return x
  const grid = [-0.9999, -0.99, -0.9, -0.7, -0.5, -0.3, -0.2, -0.1, -0.05, 0, 0.02, 0.05, 0.1, 0.2, 0.3, 0.5, 0.8, 1.2, 2, 4, 10, 100, 1000]
  for (let i = 1; i < grid.length; i++) {
    let a = grid[i - 1], b = grid[i]; const y = f(a)
    if (!Number.isFinite(y) || Math.sign(y) === Math.sign(f(b))) continue
    for (let k = 0; k < 200; k++) { const m = (a + b) / 2; if (Math.sign(f(m)) === Math.sign(y)) a = m; else b = m }
    if (ok((a + b) / 2)) return (a + b) / 2
  }
  throw fail('#NUM!')
}
const both = (n: number[]) => bad(n.some(x => x > 0) && n.some(x => x < 0))
/** Werte und Tage für XKAPITALWERT und XINTZINSFUSS: Anteil am Jahr ab dem ersten Termin */
const dated = (c: Ctx, v: Res | undefined, d: Res | undefined) => {
  const x = c.rows(v!).flat().map(n => { if (isError(n)) throw n; bad(typeof n === 'number', '#VALUE!'); return n as number }), t = c.rows(d!).flat().map(n => { if (isError(n)) throw n; bad(typeof n === 'number', '#VALUE!'); return Math.floor(n as number) })
  bad(x.length === t.length && t.every(n => n >= t[0])); return { x, t: t.map(n => (n - t[0]) / 365) }
}

// ---------------- Datenbank ----------------

/** Zeilen einer Liste, die den Kriterien entsprechen: nebeneinander gilt „und“, untereinander „oder“ */
function records(code: number): Def {
  return def('r', 3, 3, ([db, field, crit], c) => {
    const m = c.rows(db!), k = c.rows(crit!), head = m[0].map(v => typeof v === 'string' ? v.trim().toLowerCase() : v == null || isError(v) ? '' : String(v)), f = c.cell(field!)
    const col = f == null ? -1 : typeof f === 'number' ? Math.trunc(f) - 1 : head.indexOf(String(isError(f) ? '' : f).trim().toLowerCase())
    if (f == null ? code !== 2 && code !== 3 : col < 0 || col >= head.length) throw fail('#VALUE!')
    const rules = k.slice(1).map(line => line.flatMap((v, i) => {
      const name = k[0][i]
      if (v == null || v === '' || typeof name !== 'string') return []
      const at = head.indexOf(name.trim().toLowerCase()); if (at < 0) return []
      // Text ohne Vergleichszeichen trifft wie in Excel alles, was so beginnt
      return [{ at, test: criterion(typeof v === 'string' && !/^[<>=]/.test(v) && !/\*$/.test(v) && Number.isNaN(Number(v)) ? v + '*' : v, c.lang) }]
    }))
    const rows = m.slice(1).filter(r => rules.some(l => l.every(x => x.test(r[x.at])))), cells = col < 0 ? rows.map(() => 1) : rows.map(r => r[col]).filter((v): v is Exclude<Value, null> => v != null)
    if (code) return reduceBy(code, cells)
    bad(rows.length > 0, '#VALUE!'); bad(rows.length === 1); const v = rows[0][col] ?? null
    if (isError(v)) throw v
    return v
  })
}

export const FINANCE: Record<string, Def> = {
  PMT: nums(3, 5, ([r, n, pv, fv, due]) => payment(r, n, pv, fv, due ? 1 : 0)),
  FV: nums(3, 5, ([r, n, pmt, pv, due]) => -balance(r, n, pmt, pv, due ? 1 : 0)),
  PV: nums(3, 5, ([r, n, pmt, fv, due]) => -(balance(r, n, pmt, 0, due ? 1 : 0) + fv) / (1 + r) ** n),
  NPER: nums(3, 5, ([r, pmt, pv, fv, due]) => {
    if (!r) { bad(!!pmt); return -(pv + fv) / pmt }
    const c = pmt * (1 + r * (due ? 1 : 0)) / r, q = (c - fv) / (c + pv); bad(q > 0 && r > -1)
    return Math.log(q) / Math.log(1 + r)
  }),
  RATE: nums(3, 6, ([n, pmt, pv, fv, type, guess], given) => {
    bad(n > 0)
    // Sekantenverfahren ab der Schätzung
    const due = type ? 1 : 0, f = (r: number) => balance(Math.abs(r) < 1e-12 ? 0 : r, n, pmt, pv, due) + fv
    let x = given > 5 ? guess : 0.1, y = x * 1.01 + 0.0001, fx = f(x), fy = f(y)
    for (let i = 0; i < 100 && Number.isFinite(fy); i++) {
      if (Math.abs(y - x) < 1e-13 || fy === 0) {
        // Stillstand ohne Nullstelle (etwa kurz vor -100 %) ist keine Lösung
        if (Math.abs(fy) > 1e-6 * Math.max(Math.abs(pv), Math.abs(pmt * n), Math.abs(fv))) break
        return Math.abs(y) < 1e-12 ? 0 : y
      }
      if (fy === fx) break
      const z = Math.max(y - fy * (y - x) / (fy - fx), (Math.min(x, y) - 1) / 2) // nie unter -100 %
      x = y; fx = fy; y = z; fy = f(y)
    }
    throw fail('#NUM!')
  }),
  IPMT: nums(4, 6, ([r, per, n, pv, fv, due]) => interest(r, per, n, pv, fv, due ? 1 : 0)),
  PPMT: nums(4, 6, ([r, per, n, pv, fv, due]) => payment(r, n, pv, fv, due ? 1 : 0) - interest(r, per, n, pv, fv, due ? 1 : 0)),
  ISPMT: nums(4, 4, ([r, per, n, pv]) => { bad(n !== 0, '#DIV/0!'); return pv * r * (per / n - 1) }),
  CUMIPMT: total('interest'), CUMPRINC: total('principal'),
  NPV: def('sr', 2, 255, ([r, ...a], c) => { const x = c.num(r); bad(x !== -1, '#DIV/0!'); return npv(x, c.numbers(a)) }),
  IRR: def('rs', 1, 2, ([a, g], c) => { const n = c.numbers([a]); both(n); return solve(r => n[0] + npv(r, n.slice(1)), g == null ? 0.1 : c.num(g), Math.max(...n.map(Math.abs))) }),
  XNPV: def('srr', 3, 3, ([r, v, d], c) => { const q = c.num(r), { x, t } = dated(c, v, d); bad(q > -1); return sum(x.map((n, i) => n / (1 + q) ** t[i])) }),
  XIRR: def('rrs', 2, 3, ([v, d, g], c) => { const { x, t } = dated(c, v, d); both(x); return solve(r => sum(x.map((n, i) => n / (1 + r) ** t[i])), g == null ? 0.1 : c.num(g), Math.max(...x.map(Math.abs))) }),
  MIRR: def('rss', 3, 3, ([a, f, r], c) => {
    const n = c.numbers([a]), x = c.num(f), y = c.num(r); bad(n.some(v => v > 0) && n.some(v => v < 0), '#DIV/0!')
    return (-npv(y, n.map(v => Math.max(v, 0))) * (1 + y) ** n.length / (npv(x, n.map(v => Math.min(v, 0))) * (1 + x))) ** (1 / (n.length - 1)) - 1
  }),
  SLN: nums(3, 3, ([a, b, n]) => { bad(n !== 0, '#DIV/0!'); return (a - b) / n }),
  SYD: nums(4, 4, ([a, b, n, k]) => { bad(n > 0 && k >= 1 && k <= n && b >= 0); return (a - b) * (n - k + 1) * 2 / (n * (n + 1)) }),
  DDB: nums(4, 5, ([cost, rest, life, per, factor], given) => {
    const f = given > 4 ? factor : 2; bad(cost >= 0 && rest >= 0 && life > 0 && per >= 1 && per <= life && f > 0)
    const q = Math.min(1, f / life), old = cost * (1 - q) ** (per - 1), now = cost * (1 - q) ** per
    return Math.max(0, old - Math.max(now, rest))
  }),
  DB: nums(4, 5, ([cost, rest, life, per, month], given) => {
    const m = given > 4 ? Math.trunc(month) : 12; bad(cost >= 0 && rest >= 0 && life > 0 && per >= 1 && per <= life + (m < 12 ? 1 : 0) && m >= 1 && m <= 12); bad(life <= 10_000)
    if (!cost) return 0
    const q = Math.round((1 - (rest / cost) ** (1 / life)) * 1000) / 1000
    let off = cost * q * m / 12
    if (per <= 1) return off
    let done = off
    for (let i = 2; i <= per; i++) { off = i > life ? (cost - done) * q * (12 - m) / 12 : (cost - done) * q; done += off }
    return off
  }),
  EFFECT: nums(2, 2, ([r, n]) => { n = Math.trunc(n); bad(r > 0 && n >= 1); return (1 + r / n) ** n - 1 }),
  NOMINAL: nums(2, 2, ([r, n]) => { n = Math.trunc(n); bad(r > 0 && n >= 1); return ((1 + r) ** (1 / n) - 1) * n }),
  RRI: nums(3, 3, ([n, pv, fv]) => { bad(n > 0 && pv !== 0 && fv / pv >= 0); return (fv / pv) ** (1 / n) - 1 }),
  PDURATION: nums(3, 3, ([r, pv, fv]) => { bad(r > 0 && pv > 0 && fv > 0); return Math.log(fv / pv) / Math.log(1 + r) }),
  FVSCHEDULE: def('sr', 2, 2, ([p, r], c) => c.numbers([r]).reduce((x, q) => x * (1 + q), c.num(p))),
  DSUM: records(9), DAVERAGE: records(1), DCOUNT: records(2), DCOUNTA: records(3), DMAX: records(4), DMIN: records(5), DPRODUCT: records(6), DSTDEV: records(7), DSTDEVP: records(8), DVAR: records(10), DVARP: records(11), DGET: records(0),
}
