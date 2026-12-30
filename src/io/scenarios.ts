import { compare } from '../core/compare.js';
import { address, display, near } from '../core/table.js';
import { fieldName } from '../core/infer.js';
import { formulaAt, probe, simulate } from '../core/solve.js';
import type { Family, Plan } from '../core/infer.js';
import type { Decisions, State } from '../core/solve.js';
import { assemble, dataRows, reviewRows, sheetXml, Styles } from './workbook.js';
import type { ExportNotes, XCell } from './workbook.js';

const header = (value: string): XCell => ({ value, kind: 'header' });
const text = (value: string): XCell => ({ value, kind: 'plain' });
const clip = (s: string, n: number) => Array.from(s).length > n ? Array.from(s).slice(0, n-1).join('') + '…' : s;
const tab = (i: number) => 'Rule ' + (i + 1);

/** Export all alternatives as live models sharing a single input surface.
 * B3 on Compare is the root suggested by the engine. The Inputs sheet holds
 * numeric leaves at the original coordinates. Each branch reads the leaves
 * and computes its own formulas. All cross-sheet names are generated here. */
export function writeComparison(plan: Plan, family: Family, decisions: Decisions = {},
  value?: number, notes: ExportNotes = {}): Uint8Array {
  if (!plan.families.includes(family) || family.rules.length < 2)
    throw new Error('Choose a group with at least two formulas.');
  const { table } = plan, { width: w } = table;
  if (table.raw.length * (family.rules.length + 2) > 350_000)
    throw new Error('Use a smaller table to export all rules side by side.');
  const state = simulate(plan, decisions);
  if (state.pending.some(f => f !== family))
    throw new Error('Resolve the other questions before exporting this comparison.');
  if (state.errors.size || family.matches.some(id => state.edits.has(id)))
    throw new Error('Resolve errors or undo edits in the group before comparing it.');
  const q = probe(plan, family, decisions, state);
  if (!q) throw new Error('No single test input separates these rules.');
  const amount = value ?? q.after;
  if (!Number.isFinite(amount)) throw new Error('Enter a valid test value.');
  const addr = (id: number) => address(id, w);
  const edits = { ...decisions.edits, [addr(q.input)]: amount };
  const branches = family.rules.map((_, index): State => {
    const choices = { ...decisions.choices, [family.id]: index };
    const s = simulate(plan, { ...decisions, choices, edits });
    if (s.errors.size || s.blocked.size || s.pending.length)
      throw new Error('All rules need defined results at this test value.');
    return s;
  });
  const styles = new Styles();
  const inputs = dataRows(plan, branches[0], false);
  const parts = branches.map((s, i) => {
    const rows = dataRows(plan, s, false);
    for (let id = 0; id < table.raw.length; id++) {
      const r = Math.floor(id / w), c = id % w;
      if (s.formulas.has(id)) {
        if (!i) inputs[r][c] = { value: null, kind: 'calc' };
        rows[r][c].kind = s.repaired.has(id) ? 'flag' : 'calc';
      } else if (table.values[id] != null) {
        if (!i) {
          inputs[r][c].kind = id === q.input ? 'total' : 'input';
          if (id === q.input) inputs[r][c].formula = '=Compare!$B$3';
        }
        rows[r][c].formula = '=Inputs!' + addr(id);
        rows[r][c].kind = 'plain';
      }
    }
    return sheetXml(rows, styles, false, { color: '19856D' });
  });

  // Include all downstream formulas even when two branches currently agree.
  // A later edit in Excel can separate them without rebuilding the file.
  const related = new Set([q.input, ...family.matches]);
  const results: number[] = [];
  for (let id = 0; id < table.raw.length; id++) {
    if (!branches[0].formulas.has(id)) continue;
    if (related.has(id) || branches.some(s => s.formulas.get(id)!.refs.some(k => related.has(k)))) {
      related.add(id);
      results.push(id);
    }
  }
  const columns = branches.map((_, i) => tab(i));
  const fmt = (id: number) => table.formats[id] ?? table.formats[branches[0].owners.get(id)?.matches[0] ?? id];
  const label = (id: number) => fieldName(table, 'row', Math.floor(id/w)) + ' · ' + fieldName(table, 'column', id%w);
  const mark = (id: number) => Number(branches[0].owners.get(id)?.total || branches[0].linkedTotals.has(id) || false);
  // At the observed input the alternatives can agree everywhere. Keep the
  // rows exposed by the proposed edit near the top even when the gap is zero.
  const informative = new Set<number>();
  if (near(amount,q.before)) {
    for (const result of compare(plan,family,q,decisions).outcomes)
      if (result.spread != null && result.spread > 0) informative.add(result.cell);
  }
  const different = (id: number) => Number(informative.has(id) ||
    branches.some(s => !near(s.values[id]!, branches[0].values[id]!)));
  const rank = (id: number) => 2 * different(id) + mark(id);
  results.sort((a,b) => rank(b) - rank(a) || b - a);
  const rows: XCell[][] = [
    [header('Aftercell   /   Compare'), header('Shared input'), ...columns.map(header), header('Spread')],
    [text(clip(addr(q.input) + '   ' + label(q.input), 34)), text('Was ' + display(q.before, fmt(q.input))),
      ...columns.map((_, i): XCell => ({ value: formulaAt(plan, family, i, q.target), kind:'code' })), text('High minus low')],
    [{value:'Change B3 to test every rule',kind:'total'}, {value:amount,kind:'changed',fmt:fmt(q.input)},
      ...columns.map(() => text(clip(addr(q.target) + '   ' + family.name, 21))), text('Recalculates')],
    [header('Result'), header('Before'), ...columns.map(header), header('Difference')],
  ];
  const last = address(columns.length + 1, columns.length + 3).slice(0, -1);
  for (const id of results) {
    const n = rows.length + 1, format = fmt(id);
    const values = branches.map(s => s.values[id]!);
    const range = 'C' + n + ':' + last + n;
    const diff = Math.max(...values) - Math.min(...values);
    const total = mark(id);
    rows.push([
      { value:clip(addr(id) + '   ' + label(id),34), kind:total ? 'total' : 'plain' },
      { value:state.values[id], kind: 'plain', fmt: format },
      ...columns.map((name, i): XCell => ({ value:values[i], formula:"='" + name + "'!" + addr(id),
        kind:total ? 'total' : 'calc', fmt:format })),
      { value: diff, formula:'=MAX(' + range + ')-MIN(' + range + ')', kind:total ? 'flag' : 'plain', fmt:format },
    ]);
  }
  for (const note of ['Blue cells on Inputs are shared.', 'Before stays fixed at export.', 'See Source and Review for context.',
    'Check inferred rules before use.']) {
    rows.push([text(note), ...columns.map(() => text('')), text(''), text('')]);
  }
  const widths = [40, 21, ...columns.map((_, i) => Math.min(44, Math.max(26, formulaAt(plan, family, i, q.target).length+5))), 21];
  const dashboard = sheetXml(rows, styles, false, { widths, freeze: 1, active:'B3', color:'2256BF', emphasis:[3,4,5] });
  const shared = sheetXml(inputs, styles, false, { color:'2256BF' });
  const source = sheetXml(dataRows(plan, state, true), styles);
  const review = sheetXml(reviewRows(plan, state, decisions, notes, family.id), styles, true);
  return assemble(['Compare', 'Inputs', ...columns, 'Source', 'Review'], [dashboard, shared, ...parts, source, review], styles);
}
