import { address, indexOfCell, near } from './table.js';
import { evaluate, excel, instantiate, roundTo } from './expressions.js';
import type { Calculation } from './expressions.js';
import type { Family, Plan } from './infer.js';

export type Choice = number | 'values';
export interface Decisions {
  /** Rule index (zero-based), or keep the observations constant. */
  choices?: Readonly<Record<string, Choice>>;
  /** Deliberately replace these exceptional observations with the chosen recipe. */
  repair?: readonly string[];
  /** Exceptional observations reviewed and deliberately left as inputs. */
  keep?: readonly string[];
  /** What-if changes to numeric inputs, keyed by A1 address. */
  edits?: Readonly<Record<string, number>>;
}

export interface State {
  values: (number | null)[];
  formulas: Map<number, Calculation>;
  owners: Map<number, Family>;
  edits: Map<number, number>;
  repaired: Set<number>;
  kept: Set<number>;
  /** Conditional sum address -> exception that was explicitly repaired. */
  linkedTotals: Map<number, number>;
  changed: Set<number>;
  pending: Family[];
  /** Results that depend on an unanswered choice after a user edit. */
  blocked: Set<number>;
  errors: Set<number>;
}

export function selected(family: Family, decisions: Decisions): Choice | undefined {
  const pick = decisions.choices?.[family.id];
  if (pick == null) return family.rules.length === 1 && !family.review ? 0 : undefined;
  if (pick !== 'values' && (!Number.isInteger(pick) || pick < 0 || pick >= family.rules.length))
    throw new Error('Invalid rule for ' + family.id + '.');
  return pick;
}

function validation(plan: Plan, decisions: Decisions) {
  const known = new Set(plan.families.map(f => f.id));
  for (const id of Object.keys(decisions.choices ?? {})) {
    if (!known.has(id)) throw new Error('Unknown family ' + id + '.');
  }
}

export function simulate(plan: Plan, decisions: Decisions = {}): State {
  validation(plan, decisions);
  const { table, families } = plan;
  const values = table.values.slice(), formulas = new Map<number, Calculation>();
  const owners = new Map<number, Family>(), pending: Family[] = [], edits = new Map<number, number>();
  const blocked = new Set<number>(), errors = new Set<number>(), changed = new Set<number>();
  const linkedTotals = new Map<number, number>();
  const repaired = new Set((decisions.repair ?? []).map(a => indexOfCell(a, table.width, table.height)));
  const kept = new Set((decisions.keep ?? []).map(a => indexOfCell(a, table.width, table.height)));
  if (kept.size) {
    const exceptions = new Set(families.flatMap(f => f.exceptions));
    for (const id of kept) if (!exceptions.has(id) || repaired.has(id))
      throw new Error('Keep and repair are mutually exclusive exception decisions.');
  }
  for (const family of families) {
    const choice = selected(family, decisions);
    if (choice === 'values') continue;
    if (choice == null) pending.push(family);
    for (const id of [...family.matches, ...family.exceptions.filter(k => repaired.has(k))]) {
      if (owners.has(id)) throw new Error('Conflicting assignments for ' + address(id, table.width));
      owners.set(id, family);
      if (choice != null) formulas.set(id, instantiate(family.rules[choice], id, family.axis, table.width));
    }
  }
  for (const id of repaired) {
    if (!formulas.has(id) || !owners.get(id)?.exceptions.includes(id))
      throw new Error('Only an exception with a selected rule can be repaired.');
    const link = owners.get(id)?.reconciliation;
    if (link) {
      if (formulas.has(link.total) || owners.has(link.total)) throw new Error('Total belongs to another rule.');
      formulas.set(link.total, { op: 'sum', refs: link.terms });
      linkedTotals.set(link.total, id);
    }
  }
  for (const [a1, value] of Object.entries(decisions.edits ?? {})) {
    const id = indexOfCell(a1, table.width, table.height);
    if (linkedTotals.has(id)) throw new Error('Restore the original total at ' + a1 + ' before applying the repair.');
    if (owners.has(id)) throw new Error(a1 + ' belongs to a formula group. Edit an input or keep the group as values.');
    if (table.values[id] == null || !Number.isFinite(value)) throw new Error('Edit a numeric input with a finite number.');
    values[id] = value;
    edits.set(id, value);
  }
  // Topological order is just reading order. Empty cells in ranges may be ignored.
  // A blocked/error cell, on the other hand, must never silently become a zero.
  for (let id = 0; id < values.length; id++) {
    const calc = formulas.get(id), family = owners.get(id);
    if (calc) {
      if (calc.refs.some(ref => errors.has(ref))) errors.add(id);
      else if (calc.refs.some(ref => blocked.has(ref))) blocked.add(id);
      else {
        const result = evaluate(calc, values);
        if (result == null) errors.add(id);
        else values[id] = result;
      }
    } else if (family && (edits.size || repaired.size)) {
      for (const rule of family.rules) {
        const alt = instantiate(rule, id, family.axis, table.width);
        const predicted = evaluate(alt, values);
        if (alt.refs.some(ref => blocked.has(ref) || errors.has(ref))
          || predicted == null || !near(predicted, values[id]!)) {
          blocked.add(id);
          break;
        }
      }
    }
    if (errors.has(id) || blocked.has(id)) values[id] = null;
    if (table.values[id] == null ? values[id] != null : values[id] == null || !near(values[id]!, table.values[id]!))
      changed.add(id);
  }
  return { values, formulas, owners, edits, repaired, kept, linkedTotals, changed, pending, blocked, errors };
}

export function formulaAt(plan: Plan, family: Family, option = 0, id = family.matches[0]): string {
  if (!family.rules[option]) throw new Error('Unknown recipe.');
  return excel(instantiate(family.rules[option], id, family.axis, plan.table.width), plan.table.width);
}

export interface Probe {
  input: number;
  before: number;
  after: number;
  target: number;
  outputs: number[];
  /** Number of pairs separated by this change, out of n*(n-1)/2. */
  separated: number;
}

function trials(n: number, percent: boolean): number[] {
  if (percent) return [roundTo(n + 0.05, 5), roundTo(n + 0.01, 5), roundTo(n * 0.75, 5)];
  const step = 10 ** Math.max(-2, Math.floor(Math.log10(Math.max(0.01, Math.abs(n) * 0.2))));
  const delta = Math.max(step, Math.round(Math.abs(n) * 0.2 / step) * step);
  return [...new Set([roundTo(n + delta, 6), roundTo(n + 1, 6), roundTo(n * 0.5, 6)])]
    .filter(v => !near(n, v));
}

/** Search for a single-input intervention that separates the most candidate pairs.
 * Only the union of upstream ancestors needs to be replayed. No source is edited. */
export function probe(plan: Plan, family: Family, decisions: Decisions = {}, current?: State): Probe | null {
  if (family.rules.length < 2) return null;
  const state = current ?? simulate(plan, decisions);
  const { table } = plan;
  let best: Probe | null = null, bestScore = -Infinity;
  const values = state.values.slice();
  for (const target of family.matches.slice(0, 5)) {
    const variants = family.rules.map(rule => instantiate(rule, target, family.axis, table.width));
    const seen = new Set<number>(), roots = new Set<number>();
    const stack = variants.flatMap(calc => calc.refs);
    let unknown = false;
    while (stack.length && seen.size < 2048) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      if (state.blocked.has(id) || state.errors.has(id)) { unknown = true; break; }
      const calc = state.formulas.get(id);
      if (calc) {
        for (const k of calc.refs) stack.push(k);
      } else if (state.owners.has(id)) { unknown = true; break; }
      else if (values[id] != null) roots.add(id);
    }
    if (unknown || stack.length) continue;
    const steps = [...seen].filter(i => state.formulas.has(i)).sort((a, b) => a - b);
    for (const input of Array.from(roots).slice(0, 32)) {
      const before = state.values[input]!, fmt = table.formats[input];
      const changes = trials(before, fmt?.style === 'percent');
      for (let j = 0; j < changes.length; j++) {
        const after = changes[j];
        values[input] = after;
        let ok = true;
        for (const key of steps) {
          values[key] = evaluate(state.formulas.get(key)!, values);
          if (values[key] == null) { ok = false; break; }
        }
        const predictions = variants.map(v => evaluate(v, values));
        values[input] = before;
        for (const id of steps) values[id] = state.values[id];
        if (!ok || predictions.some(v => v == null || !Number.isFinite(v))) continue;
        const outputs = predictions as number[];
        let separated = 0;
        for (let a = 0; a < outputs.length; a++) {
          for (let b = a + 1; b < outputs.length; b++) if (!near(outputs[a], outputs[b])) separated++;
        }
        if (!separated) continue;
        const score = 100 * separated - j * 2 + Number(Number.isInteger(after))
          + outputs.filter(Number.isInteger).length / outputs.length;
        if (score > bestScore) {
          best = { input, before, after, target, outputs, separated };
          bestScore = score;
        }
      }
    }
    if (best && best.separated === variants.length * (variants.length - 1) / 2) break;
  }
  return best;
}

/** Only resolve a supplied outcome when it uniquely identifies one of the displayed recipes. */
export function answer(question: Probe, expected: number): number | undefined {
  const matching = question.outputs.flatMap((v, i) => near(v, expected) ? [i] : []);
  return matching.length === 1 ? matching[0] : undefined;
}
