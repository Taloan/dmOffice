// Statistik: Mittelwerte, Streuung, Rangfolge, Zusammenhang zweier Reihen.
import { type Ctx, type Def, fail, type Res } from './evaluate.ts'
import { isError, type Value } from './formula.ts'

const def = (args: string, min: number, max: number, fn: Def['fn'], err = false): Def => ({ args, min, max, fn, ...(err ? { err } : {}) })
const bad = (ok: boolean, err = '#NUM!') => { if (!ok) throw fail(err) }
const tidy = (x: number) => Number(x.toPrecision(15)) + 0
const sum = (a: number[]) => { let s = 0; for (const x of a) s += x; return s }
const mean = (a: number[]) => { bad(a.length > 0, '#DIV/0!'); return sum(a) / a.length }
const spread = (a: number[]) => { const m = mean(a); return sum(a.map(x => (x - m) ** 2)) }
/** less 1: Stichprobe, 0: Grundgesamtheit */
const variance = (a: number[], less: number) => { bad(a.length > less, '#DIV/0!'); return spread(a) / (a.length - less) }
const up = (a: number[]) => [...a].sort((x, y) => x - y)
const median = (a: number[]) => { bad(a.length > 0); const n = up(a), h = n.length >> 1; return n.length % 2 ? n[h] : (n[h - 1] + n[h]) / 2 }
const product = (a: number[]) => a.length ? a.reduce((x, y) => x * y, 1) : 0
const most = (a: number[]) => a.length ? a.reduce((x, y) => Math.max(x, y)) : 0, least = (a: number[]) => a.length ? a.reduce((x, y) => Math.min(x, y)) : 0
const modes = (a: number[]): number[] => { const n = new Map<number, number>(); for (const x of a) n.set(x, (n.get(x) ?? 0) + 1); const top = most([...n.values()]); bad(top > 1, '#N/A'); return [...n].filter(x => x[1] === top).map(x => x[0]) }
const at = (n: number[], p: number) => { const i = Math.floor(p), f = p - i; return f < 1e-12 || i + 1 >= n.length ? n[Math.min(i, n.length - 1)] : n[i] + f * (n[i + 1] - n[i]) }
const inc = (a: number[], k: number) => { bad(a.length > 0 && k >= 0 && k <= 1); return at(up(a), tidy(k * (a.length - 1))) }
const exc = (a: number[], k: number) => { const n = a.length; bad(n > 0 && k > 0 && k < 1); const p = tidy(k * (n + 1)); bad(p >= 1 && p <= n); return at(up(a), p - 1) }
const ranked = (a: number[], k: number, desc: boolean) => { bad(k >= 1 && k <= a.length); const n = up(a), i = Math.ceil(k) - 1; return n[desc ? n.length - 1 - i : i] }

/** Rechenart von TEILERGEBNIS (1–11) und AGGREGAT (1–19) */
export function reduceBy(code: number, cells: Value[], k?: number): number {
  if (code === 2) return cells.filter(v => typeof v === 'number').length
  if (code === 3) return cells.length
  const n = cells.filter((v): v is number => { if (isError(v)) throw v; return typeof v === 'number' })
  switch (code) {
    case 1: return mean(n)
    case 4: return most(n)
    case 5: return least(n)
    case 6: return product(n)
    case 7: return Math.sqrt(variance(n, 1))
    case 8: return Math.sqrt(variance(n, 0))
    case 9: return sum(n)
    case 10: return variance(n, 1)
    case 11: return variance(n, 0)
    case 12: return median(n)
    case 13: return modes(n)[0]
    case 14: return ranked(n, k!, true)
    case 15: return ranked(n, k!, false)
    case 16: return inc(n, k!)
    case 17: return inc(n, quart(k!))
    case 18: return exc(n, k!)
    default: return exc(n, quart(k!))
  }
}
const quart = (q: number) => { q = Math.trunc(q); bad(q >= 0 && q <= 4); return q / 4 }
const all = (fn: (n: number[]) => Res): Def => def('r', 1, 255, (a, c) => fn(c.numbers(a)))
const allA = (fn: (n: number[]) => number): Def => def('r', 1, 255, (a, c) => fn(c.numbersA(a)))
const withK = (fn: (n: number[], k: number) => number): Def => def('rs', 2, 2, ([a, k], c) => fn(c.numbers([a]), c.num(k)))
const rank = (avg: boolean): Def => def('srs', 2, 3, ([x, a, o], c) => { const v = c.num(x), n = c.numbers([a]), same = n.filter(y => y === v).length; bad(same > 0, '#N/A'); return n.filter(y => c.num(o) ? y < v : y > v).length + 1 + (avg ? (same - 1) / 2 : 0) })
/** Rang als Anteil, auf so viele Stellen gekürzt wie verlangt */
const percent = (open: boolean): Def => def('rss', 2, 3, ([a, x, s], c) => {
  const n = up(c.numbers([a])), v = c.num(x), d = s === undefined || s === null ? 3 : c.int(s); bad(n.length > 0 && d >= 1); bad(v >= n[0] && v <= n[n.length - 1], '#N/A')
  const low = n.filter(y => y < v).length, hit = n[low] === v, pos = hit ? low : low - 1 + (v - n[low - 1]) / (n[low] - n[low - 1])
  const p = open ? (pos + 1) / (n.length + 1) : n.length === 1 ? 1 : pos / (n.length - 1), f = 10 ** d
  return Math.floor(tidy(p * f)) / f
})
/** Zwei gleich lange Reihen; Paare mit leerer Zelle oder Text fallen weg */
const pairs = (c: Ctx, a: Res | undefined, b: Res | undefined): [number[], number[]] => {
  const x = c.rows(a!).flat(), y = c.rows(b!).flat(), p: number[] = [], q: number[] = []; bad(x.length === y.length, '#N/A')
  x.forEach((v, i) => { const w = y[i]; if (isError(v)) throw v; if (isError(w)) throw w; if (typeof v === 'number' && typeof w === 'number') { p.push(v); q.push(w) } })
  bad(p.length > 0, '#DIV/0!'); return [p, q]
}
const cross = (p: number[], q: number[]) => { const a = mean(p), b = mean(q); return sum(p.map((x, i) => (x - a) * (q[i] - b))) }
const two = (fn: (p: number[], q: number[]) => number): Def => def('a', 2, 2, ([a, b], c) => fn(...pairs(c, a, b)))
const correl = (p: number[], q: number[]) => { const d = Math.sqrt(spread(p) * spread(q)); bad(d > 0, '#DIV/0!'); return cross(p, q) / d }
/** Gerade durch die Punkte: y zuerst, wie in Excel */
const line = (y: number[], x: number[]) => { const d = spread(x); bad(d > 0, '#DIV/0!'); const m = cross(x, y) / d; return { m, b: mean(y) - m * mean(x) } }
const forecast: Def = def('saa', 3, 3, ([x, y, w], c) => { const { m, b } = line(...pairs(c, y, w)); return b + m * c.num(x) })
const shape = (a: number[], p: number) => { const m = mean(a), s = Math.sqrt(variance(a, 1)); bad(s > 0, '#DIV/0!'); return sum(a.map(x => ((x - m) / s) ** p)) }
const numeric = (s: Value) => { if (typeof s === 'number' || typeof s === 'boolean') return true; return false }

export const STAT: Record<string, Def> = {
  AVERAGE: all(mean), AVERAGEA: allA(mean), MIN: all(least), MAX: all(most), MINA: allA(least), MAXA: allA(most), MEDIAN: all(median),
  // Direkt angegebene Zahlen zählen auch als Text; Fehler zählen nicht mit
  COUNT: def('r', 1, 255, (a, c) => a.reduce<number>((n, x) => { if (isError(x)) return n; const m = c.rows(x!); if (m.length === 1 && m[0].length === 1 && x === m[0][0]) return n + (numeric(x) || typeof x === 'string' && direct(x, c) ? 1 : 0); for (const l of m) for (const v of l) if (typeof v === 'number') n++; return n }, 0), true),
  COUNTA: def('r', 1, 255, (a, c) => a.reduce<number>((n, x) => { if (x === null) return n + 1; for (const l of c.rows(x!)) for (const v of l) if (v != null) n++; return n }, 0), true),
  COUNTBLANK: def('r', 1, 1, ([a], c) => { const m = c.rows(a!); let full = 0; for (const l of m) for (const v of l) if (v != null && v !== '') full++; const size = typeof a === 'object' && a !== null && 'cols' in a ? a.rows * a.cols : m.length * m[0].length; return size - full }),
  LARGE: withK((n, k) => ranked(n, k, true)), SMALL: withK((n, k) => ranked(n, k, false)), RANK: rank(false), 'RANK.EQ': rank(false), 'RANK.AVG': rank(true),
  MODE: all(n => modes(n)[0]), 'MODE.SNGL': all(n => modes(n)[0]), 'MODE.MULT': all(n => modes(n).map(x => [x])),
  PERCENTILE: withK(inc), 'PERCENTILE.INC': withK(inc), 'PERCENTILE.EXC': withK(exc), QUARTILE: withK((n, q) => inc(n, quart(q))), 'QUARTILE.INC': withK((n, q) => inc(n, quart(q))), 'QUARTILE.EXC': withK((n, q) => exc(n, quart(q))),
  PERCENTRANK: percent(false), 'PERCENTRANK.INC': percent(false), 'PERCENTRANK.EXC': percent(true),
  STDEV: all(n => Math.sqrt(variance(n, 1))), 'STDEV.S': all(n => Math.sqrt(variance(n, 1))), STDEVP: all(n => Math.sqrt(variance(n, 0))), 'STDEV.P': all(n => Math.sqrt(variance(n, 0))), STDEVA: allA(n => Math.sqrt(variance(n, 1))), STDEVPA: allA(n => Math.sqrt(variance(n, 0))),
  VAR: all(n => variance(n, 1)), 'VAR.S': all(n => variance(n, 1)), VARP: all(n => variance(n, 0)), 'VAR.P': all(n => variance(n, 0)), VARA: allA(n => variance(n, 1)), VARPA: allA(n => variance(n, 0)),
  AVEDEV: all(n => { const m = mean(n); return mean(n.map(x => Math.abs(x - m))) }), DEVSQ: all(n => { bad(n.length > 0); return spread(n) }),
  GEOMEAN: all(n => { bad(n.length > 0 && n.every(x => x > 0)); return Math.exp(mean(n.map(Math.log))) }), HARMEAN: all(n => { bad(n.length > 0 && n.every(x => x > 0)); return n.length / sum(n.map(x => 1 / x)) }),
  TRIMMEAN: withK((n, p) => { bad(n.length > 0 && p >= 0 && p < 1); const k = Math.floor(tidy(n.length * p) / 2); return mean(up(n).slice(k, n.length - k)) }),
  FREQUENCY: def('a', 2, 2, ([a, b], c) => { const n = c.numbers([a]), bins = c.numbers([b]), by = up(bins), out = new Array<number>(bins.length + 1).fill(0); for (const x of n) { const i = by.findIndex(y => x <= y); out[i < 0 ? bins.length : bins.indexOf(by[i])]++ } return out.map(x => [x]) }),
  CORREL: two(correl), PEARSON: two(correl), RSQ: two((p, q) => correl(p, q) ** 2), SLOPE: two((y, x) => line(y, x).m), INTERCEPT: two((y, x) => line(y, x).b),
  COVAR: two((p, q) => cross(p, q) / p.length), 'COVARIANCE.P': two((p, q) => cross(p, q) / p.length), 'COVARIANCE.S': two((p, q) => { bad(p.length > 1, '#DIV/0!'); return cross(p, q) / (p.length - 1) }),
  STEYX: two((y, x) => { bad(x.length > 2, '#DIV/0!'); const d = spread(x); bad(d > 0, '#DIV/0!'); return Math.sqrt((spread(y) - cross(x, y) ** 2 / d) / (x.length - 2)) }),
  FORECAST: forecast, 'FORECAST.LINEAR': forecast,
  // Eine Einflussgröße; mehrere nebeneinander rechnet dmOffice nicht
  TREND: def('aaas', 1, 4, ([y, x, w, k], c) => {
    const ys = c.rows(y!), n = ys.length * ys[0].length, count = ys.map((l, r) => l.map((_, i) => r * l.length + i + 1)), xs = x == null ? count : c.rows(x); bad(xs.length * xs[0].length === n, '#REF!')
    const p = ys.flat(), q = xs.flat(); bad([...p, ...q].every(v => typeof v === 'number'), '#VALUE!')
    const P = p as number[], Q = q as number[], zero = k !== undefined && k !== null && !c.bool(k), { m, b } = zero ? { m: sum(P.map((v, i) => v * Q[i])) / sum(Q.map(v => v * v)), b: 0 } : line(P, Q)
    return (w == null ? xs : c.rows(w)).map(l => l.map((v): Value => { if (typeof v !== 'number') throw isError(v) ? v : fail('#VALUE!'); return b + m * v }))
  }),
  SKEW: all(a => { const n = a.length; bad(n > 2, '#DIV/0!'); return n / ((n - 1) * (n - 2)) * shape(a, 3) }),
  KURT: all(a => { const n = a.length; bad(n > 3, '#DIV/0!'); return n * (n + 1) / ((n - 1) * (n - 2) * (n - 3)) * shape(a, 4) - 3 * (n - 1) ** 2 / ((n - 2) * (n - 3)) }),
  STANDARDIZE: def('s', 3, 3, ([x, m, s], c) => { const d = c.num(s); bad(d > 0); return (c.num(x) - c.num(m)) / d }),
}
const direct = (s: string, c: Ctx) => { try { c.num(s); return true } catch (e) { if (isError(e)) return false; throw e } }
