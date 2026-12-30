import { address, near } from './table.js';
import { simulate } from './solve.js';
import type { Family, Plan } from './infer.js';
import type { Decisions, Probe } from './solve.js';

export interface Outcome {
  cell: number;
  /** Current model, before the hypothetical intervention. */
  before: number | null;
  /** One value per formula option, in the order shown to the reviewer. */
  values: (number | null)[];
  spread: number | null;
  total: boolean;
}

export interface Comparison {
  outcomes: Outcome[];
  /** A differing downstream total if available, otherwise the last divergent result. */
  highlight?: Outcome;
  unresolved: number;
  undefined: number;
}

/** Fork from the same decisions, vary one rule, hold the proposed edit fixed.
 * User edits and approved exceptions are never discarded inside a branch. */
export function compare(plan: Plan, family: Family, question: Probe, decisions: Decisions = {},
  value = question.after): Comparison {
  if (!plan.families.includes(family) || !family.matches.includes(question.target) || !Number.isFinite(value))
    throw new Error('The intervention does not belong to this group.');
  const before = simulate(plan, decisions);
  const { width } = plan.table;
  const input = address(question.input, width);
  const edits = { ...decisions.edits, [input]: value };
  const results: (number | null)[][] = [];
  const touched = new Set<number>([question.target]);
  const unresolved = new Set<number>(), errors = new Set<number>();
  const totals = new Set<number>();
  for (let i = 0; i < family.rules.length; i++) {
    const choices = { ...decisions.choices, [family.id]: i };
    const state = simulate(plan, { ...decisions, choices, edits });
    for (const id of state.formulas.keys()) {
      const now = state.values[id], was = before.values[id];
      if ((now == null || was == null) ? now !== was : !near(now, was)) touched.add(id);
      if (state.owners.get(id)?.total || state.linkedTotals.has(id)) totals.add(id);
    }
    for (const id of state.blocked) unresolved.add(id);
    for (const id of state.errors) errors.add(id);
    results.push(state.values);
  }
  const outcomes = [...touched].sort((a, b) => a - b).map(cell => {
    const values = results.map(branch => branch[cell]);
    const v = values.filter((x): x is number => x != null);
    const low = Math.min(...v), high = Math.max(...v);
    const spread = v.length === 0 || v.length !== values.length ? null : near(low, high) ? 0 : high - low;
    return { cell, before: before.values[cell], values, spread, total: totals.has(cell) };
  });
  const differing = outcomes.filter(row => row.spread != null && row.spread > 0);
  return { outcomes, highlight: differing.filter(row => row.total).at(-1) ?? differing.at(-1),
    unresolved: unresolved.size, undefined: errors.size };
}
