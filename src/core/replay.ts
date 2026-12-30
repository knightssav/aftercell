import { evaluate, instantiate, ranged } from './expressions.js';
import { near } from './table.js';
import type { Calculation } from './expressions.js';
import type { Family } from './infer.js';
import type { Table } from './table.js';

/** Bound the result over observed replay choices (including keeping each group fixed).
 * Ranges are monotone. All other operations have at most three operands and are
 * monotone in each over boxes avoiding zero divisors, so check every corner.
 * This is a numerical guard against drift, not a formal floating-point proof. */
function endpoints(calc: Calculation, low: (number | null)[], high: (number | null)[], work: (number | null)[]) {
  let min = Infinity, max = -Infinity;
  if (ranged(calc.op)) {
    const a = evaluate(calc, low), b = evaluate(calc, high);
    if (a == null || b == null) return null;
    return [a, b];
  }
  const changed = calc.refs.filter(k => low[k] !== high[k]);
  let valid = true;
  for (let bits = 0; bits < 2 ** changed.length; bits++) {
    changed.forEach((k, i) => { work[k] = bits & (1 << i) ? low[k] : high[k]; });
    const v = evaluate(calc, work);
    if (v == null) { valid = false; break; }
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  for (const id of changed) work[id] = low[id];
  return valid ? [min, max] : null;
}

export function replayGate(table: Table, families: Family[], permissive: boolean): number {
  const low = table.values.slice(), high = table.values.slice(), work = table.values.slice();
  const owners = new Map<number, Family>();
  for (const f of families) for (const id of f.matches) owners.set(id, f);
  const withheld = new Set<number>();
  for (let id = 0; id < low.length; id++) {
    const owner = owners.get(id);
    if (!owner) continue;
    const obs = table.values[id]!;
    let lo = obs, hi = obs;
    for (const rule of owner.rules) {
      const calc = instantiate(rule, id, owner.axis, table.width);
      const bounds = endpoints(calc, low, high, work);
      if (!bounds || !near(bounds[0], obs) || !near(bounds[1], obs)) {
        withheld.add(id);
        break;
      }
      lo = Math.min(lo, bounds[0]);
      hi = Math.max(hi, bounds[1]);
    }
    if (!withheld.has(id)) {
      low[id] = work[id] = lo;
      high[id] = hi;
    }
  }
  let count = 0;
  for (const f of families) {
    f.matches = f.matches.filter(id => !withheld.has(id));
    const actual = f.matches.map(id => table.values[id]!).filter(x => x !== 0);
    f.distinct = new Set(actual).size;
    if (!f.total && f.matches.length < (permissive ? 2 : 3)) f.matches = [];
    count += f.matches.length;
  }
  return owners.size - count;
}
