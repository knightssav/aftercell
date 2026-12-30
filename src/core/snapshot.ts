import { address, makeTable, near } from './table.js';
import { evaluate, instantiate } from './expressions.js';
import { simulate } from './solve.js';
import type { Grid, Table } from './table.js';
import type { Decisions } from './solve.js';
import type { Family, Plan } from './infer.js';

export type Verdict = 'supported' | 'multiple' | 'fixed' | 'conflict' | 'untested';
export interface SnapshotResult {
  id: string;
  status: Verdict;
  checked: number;
  changed: number;
  /** Counts by rule index, on matched cells only. Exceptions are outside the test. */
  failures: number[];
  surviving: number[];
  /** Safe to propose for explicit adoption only after matching a changed output. */
  suggestion?: number;
  witness?: {
    cell: number;
    original: number;
    observed: number;
    predictions: (number | null)[];
  };
}

export interface SnapshotReport {
  changedCells: number;
  groups: SnapshotResult[];
  /** Comparison to the entire model under active decisions, changing just
   * observed roots. Pending outcomes are excluded, not treated as correct. */
  replay: {
    inputs: number;
    tested: number;
    passed: number;
    blocked: number;
    mismatches: { cell: number; observed: number; predicted: number | null }[];
  };
}

function align(a: Table, b: Table) {
  if (a.width !== b.width || a.height !== b.height)
    throw new Error('The second table needs the same ' + a.height + ' rows and ' + a.width + ' columns.');
  let changed = 0;
  for (let id = 0; id < a.raw.length; id++) {
    const x = a.values[id], y = b.values[id];
    if (x == null || y == null) {
      if (x !== y || String(a.raw[id] ?? '').trim() !== String(b.raw[id] ?? '').trim())
        throw new Error('The label or cell type at ' + address(id, a.width) +
          ' differs. Match the labels, blanks and positions first.');
    } else if (!near(x, y)) changed++;
  }
  return changed;
}

function challenge(f: Family, a: Table, b: Table): SnapshotResult {
  const failures = f.rules.map(() => 0);
  let checked = 0, changed = 0, highest = -1;
  let witness: SnapshotResult['witness'];
  for (const id of f.matches) {
    const observed = b.values[id]!, original = a.values[id]!;
    const outputChanged = !near(observed, original);
    let informative = outputChanged;
    let n = 0;
    const predictions = f.rules.map((rule, index) => {
      const calc = instantiate(rule, id, f.axis, a.width);
      if (calc.refs.some(k => a.values[k] != null && !near(a.values[k]!, b.values[k]!))) informative = true;
      const v = evaluate(calc, b.values);
      if (v == null || !near(v, observed)) { failures[index]++; n++; }
      return v;
    });
    if (outputChanged) changed++;
    if (informative) {
      checked++;
      const weight = (n && n < predictions.length ? 100 : 0) + n * 3 + Number(outputChanged);
      if (weight > highest) {
        highest = weight;
        witness = { cell: id, original, observed, predictions };
      }
    }
  }
  const surviving = failures.flatMap((n,i) => n ? [] : [i]);
  const status: Verdict = !checked ? 'untested' : !surviving.length
    ? (changed ? 'conflict' : 'fixed') : changed && surviving.length === 1 && !f.truncated ? 'supported' : 'multiple';
  return { id:f.id, status, checked, changed, failures, surviving,
    suggestion: status === 'supported' ? surviving[0] : undefined, witness };
}

/** Test existing candidates against another observation. No fitting on the
 * second table. An unchanged or ambiguous outcome cannot endorse a rule. */
export function checkSnapshot(plan: Plan, grid: Grid, decisions: Decisions = {}): SnapshotReport {
  const a = plan.table, b = makeTable(grid);
  const changedCells = align(a,b);
  const groups = plan.families.map(f => challenge(f,a,b));
  const policy = { ...decisions, edits:{} };
  const base = simulate(plan, policy);
  const edits: Record<string, number> = Object.create(null);
  for (let id = 0; id < a.values.length; id++) {
    const value = b.values[id];
    if (value != null && !base.owners.has(id) && !base.formulas.has(id) && !near(a.values[id]!, value))
      edits[address(id, a.width)] = value;
  }
  const model = simulate(plan, { ...policy, edits });
  const replay: SnapshotReport['replay'] = {inputs:Object.keys(edits).length, tested:0,
    passed:0, blocked:model.blocked.size, mismatches:[]};
  for (const [id, calc] of model.formulas) {
    const observed = b.values[id], predicted = model.values[id];
    if (observed == null || model.blocked.has(id)) continue;
    if (near(observed, a.values[id]!) && predicted != null && near(observed, predicted) &&
        !calc.refs.some(k => model.changed.has(k))) continue;
    replay.tested++;
    if (predicted != null && near(observed,predicted)) replay.passed++;
    else replay.mismatches.push({cell:id,observed,predicted});
  }
  return {changedCells,groups,replay};
}
