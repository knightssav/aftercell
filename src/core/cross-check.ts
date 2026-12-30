import { evaluate, excel, instantiate, previous, ranged } from './expressions.js';
import { analyze } from './infer.js';
import { address, indexOfCell, makeTable, near, parseNumber } from './table.js';
import type { Grid } from './table.js';

export interface ReadingCheck {
  cell: string;
  alternate: string;
  target: string;
  formula: string;
  support: number;
  axis: 'row' | 'column';
}

/** Identify another *supplied* reading that would repair an arithmetic mismatch.
 * A suggestion needs support from other examples. Never change the observation
 * or use the suggested value to fit the very rule that supports it. */
export function crossCheck(grid: Grid, alternatives: Readonly<Record<string, string>>): ReadingCheck[] {
  if (!Object.keys(alternatives).length) return [];
  const t = makeTable(grid);
  const variant = new Map<number, { text: string; value: number }>();
  for (const [label, text] of Object.entries(alternatives)) {
    const cell = indexOfCell(label, t.width, t.height);
    const next = parseNumber(text);
    if (next && t.values[cell] != null && !near(next.value, t.values[cell]!))
      variant.set(cell, { text, value: next.value });
  }
  if (!variant.size) return [];
  const plan = analyze(t, { policy: 'permissive' });
  const candidates = new Map<number, ReadingCheck>();
  const protectedCells = new Set<number>();
  const addr = (id: number) => address(id, t.width);
  const work = t.values.slice();
  for (const f of plan.families) {
    const rule = f.rules[0];
    if (f.matches.length < 4 || f.distinct < 4 || f.exceptions.length * 3 > f.matches.length ||
        ranged(rule.op) || previous(rule.op) || rule.anchor != null || rule.op === 'scale') continue;
    for (const id of f.matches) {
      protectedCells.add(id);
      for (const ref of instantiate(rule, id, f.axis, t.width).refs) protectedCells.add(ref);
    }
    for (const id of f.exceptions) {
      const calc = instantiate(rule, id, f.axis, t.width);
      const repairs: number[] = [];
      for (const cell of [id, ...calc.refs]) {
        const alt = variant.get(cell);
        if (!alt) continue;
        work[cell] = alt.value;
        const result = evaluate(calc, work);
        if (result != null && near(result, work[id]!)) repairs.push(cell);
        work[cell] = t.values[cell];
      }
      if (repairs.length !== 1) continue;
      const cell = repairs[0];
      candidates.set(cell, { cell: addr(cell), target: addr(id), alternate: variant.get(cell)!.text,
        formula: excel(calc, t.width), support: f.matches.length, axis: f.axis });
    }
  }
  return [...candidates].filter(([cell]) => !protectedCells.has(cell)).map(([, check]) => check);
}
