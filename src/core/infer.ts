import { repeatedBlocks } from './blocks.js';
import { replayGate } from './replay.js';
import { columnLabel, makeTable, near } from './table.js';
import type { Grid, Table } from './table.js';
import { anchored, evaluate, instantiate, operation, previous, ranged, roundTo } from './expressions.js';
import type { Axis, Op, Rule } from './expressions.js';

export interface Reconciliation {
  exception: number;
  total: number;
  /** What the repeated row/column rule predicts before edits. */
  predicted: number;
  /** Printed total less the other observed line items. */
  residual: number;
  terms: number[];
}

export interface Family {
  /** Stable within a particular observation. */
  id: string;
  axis: Axis;
  field: number;
  name: string;
  /** The same recipe fits every cell here. Exceptions stay as observed. */
  matches: number[];
  exceptions: number[];
  rules: Rule[];
  /** Number of distinct non-zero matched outputs. Not a confidence score. */
  distinct: number;
  total: boolean;
  truncated: boolean;
  /** Number of repeated bands with informative support for a shared stencil. */
  blocks?: number;
  /** Approving this exception can restore its corroborating sum. */
  reconciliation?: Reconciliation;
  /** Require human approval even with only one surviving recipe. */
  review?: 'gaps' | 'constant' | 'weak' | 'boundary';
}

export interface Plan {
  table: Table;
  families: Family[];
  withheld: number;
}

export interface Options {
  axis?: Axis | 'both';
  /** This setting exists for the published ablation, not for automatic approval. */
  policy?: 'conservative' | 'permissive';
}

const SUM_LABEL = /\b(grand total|sub[ -]?total|totals?|sum|combined|overall|totale|somme|suma|totaux|gesamt)\b|合计|合計|总计|總計|小計/i;
const AVG_LABEL = /\b(avg|average|mean|moyenne|promedio|durchschnitt)\b|平均/i;
const MIN_LABEL = /\b(min|minimum|lowest)\b/i;
const MAX_LABEL = /\b(max|maximum|highest)\b/i;
const RATE_LABEL = /\b(tax|fee|fees|commission|payout|profit|discount|markup|bonus|interest|overhead|vat|gst|rate|margin|share|cost|rebate|royalt(?:y|ies)|cashback|tips?)\b/i;
const ID_LABEL = /^(seq[_ ]?no|id|no\.?|code|zip|year|month|day|number|serial|index|#|sku|date|period|rank|week|order id|quarter)$/i;
const BALANCE = /\b(balance|running|cumulative|cumul|to date|stock|ytd)\b/i;
const TREND = /(?:\b(change|delta|growth|variance|yoy|mom|qoq|wow|gain|diff(?:erence)?)\b|Δ)/i;
const MAX_CHOICES = 8;
const WINDOW = 12;

function aggregate(label: string): Op | undefined {
  return AVG_LABEL.test(label) ? 'mean' : MIN_LABEL.test(label) ? 'min' :
    MAX_LABEL.test(label) ? 'max' : SUM_LABEL.test(label) ? 'sum' : undefined;
}

function findLabel(table: Table, start: number, step: number, count: number): string {
  let label = '';
  for (let i = 0; i < Math.min(10, count); i++) {
    const id = start + step * i;
    if (table.values[id] != null) break;
    const raw = table.raw[id];
    if (typeof raw === 'string' && raw.trim()) label = raw.trim().slice(0, 120);
  }
  return label;
}

/** A field is the proposed output column or row, a position is one repeated example. */
class Layout {
  readonly count: number;
  readonly length: number;
  readonly step: number;
  readonly stride: number;
  readonly labels: string[];
  readonly aggregates: (Op | undefined)[];
  readonly cross: boolean[];
  readonly data: Float64Array[];
  readonly percentages: boolean[];
  readonly anchors: number[] = [];

  constructor(readonly table: Table, readonly axis: Axis) {
    const column = axis === 'column';
    this.count = column ? table.width : table.height;
    this.length = column ? table.height : table.width;
    this.step = column ? 1 : table.width;
    this.stride = column ? table.width : 1;
    this.labels = Array.from({ length: this.count }, (_, i) =>
      findLabel(table, i * this.step, this.stride, this.length));
    this.aggregates = this.labels.map(aggregate);
    this.cross = Array.from({ length: this.length }, (_, i) =>
      !!aggregate(findLabel(table, i * this.stride, this.step, this.count)));
    this.percentages = [];
    this.data = this.labels.map((_, field) => {
      const data = new Float64Array(this.length);
      let perc = 0, numbers = 0;
      for (let pos = 0; pos < this.length; pos++) {
        const id = this.id(field, pos);
        data[pos] = table.values[id] ?? NaN;
        if (Number.isFinite(data[pos])) numbers++;
        if (table.formats[id]?.style === 'percent') perc++;
      }
      this.percentages[field] = perc > numbers / 2;
      return data;
    });
    // Standalone assumptions above/left of the table, e.g. "VAT  8.25%".
    for (let p = 0; p < Math.min(8, this.length); p++) {
      const nums: number[] = [];
      for (let f = 0; f < this.count; f++) if (Number.isFinite(this.data[f][p])) nums.push(f);
      if (nums.length > 5) continue;
      for (const f of nums) {
        const id = this.id(f, p), v = table.values[id]!;
        const prev = f > 0 ? table.raw[id - this.step] : null;
        if (v > 0 && v < 1 && ((nums.length === 1 && table.formats[id]?.style === 'percent')
          || (typeof prev === 'string' && RATE_LABEL.test(prev)))) this.anchors.push(id);
      }
    }
  }
  id(f: number, p: number) { return this.step * f + this.stride * p; }
}

export function fieldName(table: Table, axis: Axis, field: number): string {
  const col = axis === 'column';
  return findLabel(table, col ? field : field * table.width, col ? table.width : 1, col ? table.height : table.width)
    || (col ? 'Column ' + columnLabel(field) : 'Row ' + (field + 1));
}

interface Fit {
  rule: Rule;
  hits: number[];
  misses: number[];
  distinct: number;
  tier: number;
  priority: number;
  nonzero: number;
  review?: Family["review"];
}

function compute(frame: Layout, target: number, rule: Rule, pos: number): number {
  const { op, a, b } = rule, data = frame.data;
  if (ranged(op)) {
    let n = 0, value = op === 'min' ? Infinity : op === 'max' ? -Infinity : 0;
    for (let i = a; i <= b!; i++) {
      const x = data[i][pos];
      if (!Number.isFinite(x)) continue;
      n++;
      value = op === 'min' ? Math.min(value, x) : op === 'max' ? Math.max(value, x) : value + x;
    }
    if (n < 2) return NaN;
    return operation(op, value, n, 0);
  }
  const x = data[a][pos];
  if (!Number.isFinite(x)) return NaN;
  if (anchored(op)) {
    if (rule.anchor! >= frame.id(target, pos)) return NaN;
    return operation(op, x, frame.table.values[rule.anchor!]!, 0);
  }
  if (op === 'trend' || op === 'change') return operation(op, x, data[a][pos - 1], 0);
  if (op === 'running') return operation(op, x, data[target][pos - 1], 0);
  return operation(op, x, b == null ? 0 : data[b][pos], op === 'roll' ? data[target][pos - 1] : rule.c != null ? data[rule.c][pos] : 0, rule.factor);
}

function precision(frame: Layout, id: number): number | undefined {
  const fmt = frame.table.formats[id];
  if (!fmt?.explicit || (fmt.places === 0 && fmt.style === 'number')) return undefined;
  return fmt.places + (fmt.style === 'percent' ? 2 : 0);
}

function consistent(frame: Layout, target: number, pos: number, value: number): boolean {
  const observed = frame.data[target][pos];
  if (near(value, observed)) return true;
  const digits = precision(frame, frame.id(target, pos));
  return digits != null && near(roundTo(value, digits), observed);
}

function separatedBlock(frame: Layout, sample: number[], source: number, target: number) {
  let gap = 0;
  for (let field = source + 1; field < target; field++) {
    if (sample.some(p => Number.isFinite(frame.data[field][p]))) gap = 0;
    else if (++gap >= 2) return true;
  }
  return false;
}

/** Cheap rejection on a spread of informative examples, followed by full replay. */
function assess(frame: Layout, target: number, positions: number[], sample: number[], rule: Rule, permissive: boolean): Fit | null {
  const { op, a, b } = rule;
  const label = frame.labels[target];
  const labelled = frame.aggregates[target] === op;
  const minimum = permissive ? 2 : labelled ? 1 : op === 'scale' ? 4 : 3;
  if (positions.length < minimum) return null;
  const skipFirst = previous(op) && (positions[0] === 0 || op === 'running' || op === 'roll'
    || !Number.isFinite(frame.data[a][positions[0] - 1]));
  const allowed = permissive ? Math.floor(positions.length / 3) : positions.length >= 5
    ? Math.max(1, Math.floor(positions.length * 0.08)) : 0;
  let fail = 0;
  for (const p of sample) {
    if (p === positions[0] && skipFirst) continue;
    const x = compute(frame, target, rule, p);
    if (!Number.isFinite(x) || !consistent(frame, target, p, x)) {
      if (++fail > Math.min(allowed, 2)) return null;
    }
  }

  const hits: number[] = [], misses: number[] = [];
  const seen = new Set<number>();
  let nonzero = 0, firstUseful = 0, lastUseful = 0, differsA = 0, differsB = 0;
  let round: number | undefined, hidden = 0, minPlaces = 16;
  for (const p of positions) {
    if (skipFirst && p === positions[0]) continue;
    const predicted = compute(frame, target, rule, p), observed = frame.data[target][p];
    const id = frame.id(target, p);
    if (!Number.isFinite(predicted) || !consistent(frame, target, p, predicted)) {
      if (Number.isFinite(predicted)) misses.push(id);
      else hidden++;
      if (misses.length + hidden > allowed) return null;
      continue;
    }
    if (!near(predicted, observed)) {
      const digits = precision(frame, id)!;
      if (round != null && round !== digits) return null;
      round = digits;
    }
    if (frame.table.formats[id]?.explicit) minPlaces = Math.min(minPlaces, precision(frame, id) ?? 16);
    const va = frame.data[a][p], vb = b == null ? NaN : frame.data[b][p];
    if (Number.isFinite(va) && va !== 0) firstUseful++;
    if (Number.isFinite(vb) && vb !== 0) lastUseful++;
    if (!near(observed, va)) differsA++;
    if (b != null && !near(observed, vb)) differsB++;
    hits.push(id);
    if (observed !== 0) {
      nonzero++;
      if (seen.size < 256) seen.add(observed);
    }
  }
  if (hits.length < minimum || !nonzero || (round != null && round > minPlaces)) return null;
  if (!permissive) {
    if ((!labelled && (seen.size < minimum || nonzero < minimum)) || (labelled && seen.size < Math.min(hits.length, 1))) return null;
    if (!labelled && nonzero * 5 < hits.length) return null;
    if (op !== 'min' && op !== 'max') {
      const informative = labelled ? 1 : 2;
      if (firstUseful < informative || differsA < informative) return null;
      if (b != null && (lastUseful < informative || differsB < informative)) return null;
    }
    // Ignore an apparently perfect encoding of a regular calendar or row number.
    if (positions.length >= 4 && !labelled) {
      const v = frame.data[target], d = v[positions[1]] - v[positions[0]];
      if ((d === 1 || d === -1) && positions.every((p, i) => Number.isInteger(v[p]) && v[p] === v[positions[0]] + i * d)) return null;
    }
  }
  if (round != null) {
    // A single Excel formula must replay *all* matches, including the exact ones.
    if (hits.some(id => !near(roundTo(frame.table.values[id]!, round!), frame.table.values[id]!))) return null;
    rule.digits = round;
  }
  const equivalentSum = frame.aggregates[target] === 'sum' && op === 'add';
  const tier = labelled || equivalentSum ? 5 : anchored(op) ? 4 :
    (op === 'scale' ? 1 : op === 'growth' || op === 'margin' || op === 'markup' || op === 'discount' ? 2 : 3);
  const recency = Math.max(a, b ?? a);
  const priority = (labelled ? 5 : 0) + (op === 'sum' ? 2 : 0) +
    (op === 'scale' && RATE_LABEL.test(label) ? 2 : 0) + recency / (target + 1);
  let review: Family['review'];
  if (!permissive) {
    if (hidden > 0 || misses.length > 1) review = 'gaps';
    else if (op === 'scale') review = 'constant';
    else if (!ranged(op) && separatedBlock(frame, sample, Math.max(a, b ?? 0, rule.c ?? 0), target))
      review = 'boundary';
    else if (labelled && hits.length < 3 && a > 0 && sample.some(p =>
      Number.isFinite(frame.data[a - 1][p]) && !frame.aggregates[a - 1])) review = 'boundary';
    else if (!labelled && b != null && rule.c == null && !ranged(op) && hits.length >= 3) {
      // Comparing several percentages of the same underlying number gives only
      // one piece of evidence. Detect proportional operands before trusting them.
      let ratio: number | undefined, independent = false;
      for (const id of hits) {
        const pos = frame.axis === 'column' ? Math.floor(id / frame.table.width) : id % frame.table.width;
        const x = frame.data[a][pos], y = frame.data[b][pos];
        if (y === 0) { if (x !== 0) independent = true; continue; }
        if (ratio == null) ratio = x / y;
        if (!near(x, ratio * y)) { independent = true; break; }
      }
      if (!independent) review = 'weak';
    }
  }
  return { rule, hits, misses, distinct: seen.size, nonzero, priority, tier, review };
}

function spread(values: number[], count: number): number[] {
  if (values.length <= count) return values;
  return Array.from({ length: count }, (_, i) => values[Math.round(i * (values.length - 1) / (count - 1))]);
}

/** Allow tidy proportional rates. Do not synthesize arbitrary intercepts or constants. */
function rates(data: Float64Array[], target: number, a: number, probes: number[]): number[] {
  const options = new Set<number>();
  for (const p of probes) {
    const coefficient = data[target][p] / data[a][p];
    if (coefficient <= 0 || !Number.isFinite(coefficient) || coefficient > 1000) continue;
    const k = roundTo(coefficient, 4);
    if (k >= 0.0001 && k !== 1 && near(k, coefficient)) options.add(k);
    if (options.size === 3) break;
  }
  return Array.from(options);
}

function bestFits(frame: Layout, target: number, positions: number[], permissive: boolean): Fit[] {
  const v = frame.data[target];
  const sample = spread(positions.filter(p => v[p] !== 0), 9);
  const agg = frame.aggregates[target], label = frame.labels[target];
  if (!sample.length || (!agg && positions.length < (permissive ? 2 : 3))) return [];
  if (!permissive && (ID_LABEL.test(label) || /\brank\b/i.test(label) || (!agg && new Set(positions.map(p => v[p])).size < 3))) return [];
  const fits: Fit[] = [];
  const test = (op: Op, a: number, b?: number, factor?: number, anchor?: number, c?: number) => {
    const fit = assess(frame, target, positions, sample, { op, a, b, factor, anchor, c }, permissive);
    if (fit) fits.push(fit);
  };
  const start = Math.max(0, target - WINDOW);
  const fields: number[] = [];
  for (let i = start; i < target; i++)
    if (sample.some(p => Number.isFinite(frame.data[i][p]))) fields.push(i);
  for (const a of fields) {
    if (TREND.test(label) || frame.percentages[target]) {
      test('trend', a);
      if (!frame.percentages[target]) test('change', a);
    }
    if (BALANCE.test(label)) test('running', a);
    for (const anchor of frame.anchors) {
      test('fixedRate', a, undefined, undefined, anchor);
      test('fixedDiscount', a, undefined, undefined, anchor);
      test('fixedMarkup', a, undefined, undefined, anchor);
    }
    for (const b of fields) {
      if (a === b) continue;
      if (a < b) {
        if (b !== a + 1) test('add', a, b);
        test('multiply', a, b);
      }
      test('subtract', a, b);
      test('divide', a, b);
      if (BALANCE.test(label)) test('roll', a, b);
      if (frame.percentages[target] || TREND.test(label) || /margin|ratio|rate|\%/i.test(label)) {
        test('margin', a, b);
        test('growth', a, b);
      }
      if (frame.percentages[b] || RATE_LABEL.test(frame.labels[b]) || Math.abs(frame.data[b][sample[0]]) < 1) {
        test('markup', a, b);
        test('discount', a, b);
      }
    }
  }
  const rangeLimit = agg ? Math.min(2048, target) : Math.min(48, target);
  const operator = agg ?? 'sum';
  // The common contiguous block ends immediately above or to the left. Skip empty spacers.
  let last = target - 1;
  while (last >= 0 && last >= target - 3 && !sample.some(p => Number.isFinite(frame.data[last][p]))) last--;
  if (last >= 1) {
    for (let a = last - 1; a >= target - rangeLimit; a--) {
      if (!sample.some(p => Number.isFinite(frame.data[a][p]) && frame.data[a][p] !== 0)) continue;
      test(operator, a, last);
    }
  }
  // A third operand costs more evidence. Search a short window only on labelled
  // amounts and balances, after simpler visible expressions fail.
  if (!fits.some(f => !f.misses.length) && positions.length >= 4 &&
    (RATE_LABEL.test(label) || BALANCE.test(label) || /\b(net|pay|due|total|remaining|amount|final|revenue|earned|sales)\b/i.test(label))) {
    const recent = fields.slice(-6);
    for (const a of recent) for (const b of recent) for (const c of recent) {
      if (a === b || a === c || b === c) continue;
      if (b < c) test('lessTwo', a, b, undefined, undefined, c);
      if (a > b) continue;
      test('addSubtract', a, b, undefined, undefined, c);
      test('productPlus', a, b, undefined, undefined, c);
      test('productMinus', a, b, undefined, undefined, c);
      if (frame.percentages[c] || RATE_LABEL.test(frame.labels[c])) {
        test('productDiscount', a, b, undefined, undefined, c);
        test('productMarkup', a, b, undefined, undefined, c);
      }
    }
  }
  // Exact visible operands beat invented constants. Rate alternatives compete with one another.
  if (!fits.some(f => !f.misses.length) && (!agg || RATE_LABEL.test(label))
      && (frame.axis === 'column' || RATE_LABEL.test(label) || frame.percentages[target] || permissive)) {
    for (const a of fields)
      for (const k of rates(frame.data, target, a, sample)) test('scale', a, undefined, k);
  }
  // Leading all-zero line items still belong to a contiguous sum.
  // Prefer the adjacent numeric block boundary over a later first non-zero.
  for (const fit of fits) if (fit.rule.op === 'sum') {
    let start = fit.rule.a;
    while (start > 0 && target - start < rangeLimit && !frame.aggregates[start - 1]
      && !ID_LABEL.test(frame.labels[start - 1])
      && positions.every(p => frame.data[start - 1][p] === 0)) start--;
    if (fit.review === 'boundary' && start < fit.rule.a && (start === 0 ||
        frame.aggregates[start-1] || !positions.some(p => Number.isFinite(frame.data[start-1][p]))))
      delete fit.review;
    fit.rule.a = start;
  }
  fits.sort((a, b) => b.hits.length - a.hits.length || b.tier - a.tier || b.priority - a.priority);
  const top = fits[0];
  if (!top || permissive) return fits.slice(0, 1);
  // A decision is a choice of behavior on the same observed cells.
  return fits.filter(f => f.tier === top.tier && f.hits.length === top.hits.length
    && f.hits.every((id, i) => top.hits[i] === id));
}

interface Proposal extends Family {
  weight: number;
}

/** An independent arithmetic check on an exceptional reading. The sum is
 * conditional on accepting the correction, never active on an inconsistent table. */
function reconcile(table: Table, f: Family): Reconciliation | undefined {
  if (f.rules.length !== 1 || f.exceptions.length !== 1 || f.review || f.matches.length < 3 ||
      previous(f.rules[0].op) || ranged(f.rules[0].op)) return;
  const exception = f.exceptions[0], terms = [...f.matches, exception].sort((a,b) => a-b);
  const column = f.axis === 'column', step = column ? table.width : 1;
  if (!terms.every((v, i) => v === terms[0] + step * i)) return;
  const total = terms.at(-1)! + step;
  if (total >= table.raw.length || (!column && total % table.width === 0)) return;
  const pos = column ? Math.floor(total / table.width) : total % table.width;
  if (aggregate(fieldName(table, column ? 'row' : 'column', pos)) !== 'sum') return;
  const amount = table.values[total];
  if (amount == null) return;
  const predicted = evaluate(instantiate(f.rules[0], exception, f.axis, table.width), table.values);
  if (predicted == null || (table.values[exception] == null && predicted === 0)) return;
  const rest = f.matches.reduce((s, k) => s + table.values[k]!, 0);
  const residual = amount - rest;
  if (!near(residual, predicted) || !near(rest + predicted, amount)) return;
  return { exception, total, predicted, residual, terms };
}

/** Skip one internal blank only when the remaining examples independently
 * support a unique formula and the missing value reconciles a printed sum. */
function missingOutput(frame: Layout, field: number, total: number): Proposal | undefined {
  const data = frame.data[field];
  if (total < 5 || !Number.isFinite(data[total])) return;
  const positions: number[] = [];
  let missing = -1;
  for (let p = total - 1; p >= 0 && !frame.cross[p]; p--) {
    if (Number.isFinite(data[p])) positions.push(p);
    else if (missing < 0 && positions.length > 0 && p > 0 && Number.isFinite(data[p-1])
          && !String(frame.table.raw[frame.id(field,p)] ?? '').trim()) missing = p;
    else break;
  }
  if (missing < 0 || positions.length < 4) return;
  positions.reverse();
  const fits = bestFits(frame, field, positions, false);
  if (fits.length !== 1 || fits[0].review || fits[0].hits.length !== positions.length) return;
  const axis = frame.axis, fit = fits[0];
  const index = axis === 'column' ? columnLabel(field) : String(field + 1);
  const id = 'gap-' + (axis === 'column' ? 'col-' : 'row-') + index + '-' + (positions[0] + 1);
  const f: Proposal = { id, axis, field, name: fieldName(frame.table, axis, field), weight: 80,
    total: false, distinct: fit.distinct, matches: fit.hits, exceptions: [frame.id(field, missing)],
    rules: [fit.rule], truncated: false };
  if (reconcile(frame.table, f)) return f;
}

function scan(layout: Layout, permissive: boolean): Proposal[] {
  const found: Proposal[] = [];
  for (let field = 1; field < layout.count; field++) {
    const v = layout.data[field];
    let positions: number[] = [];
    const flush = () => {
      if (!positions.length) return;
      let fits = bestFits(layout, field, positions, permissive);
      // A label such as "Subtotal" may be a per-item product instead of a
      // range sum. Include the crossing grand total only for a real aggregate.
      if (layout.aggregates[field] && positions.some(p => layout.cross[p]) &&
        fits[0]?.rule.op !== layout.aggregates[field]) {
        positions = positions.filter(p => !layout.cross[p]);
        if (!positions.length) return;
        fits = bestFits(layout, field, positions, permissive);
      }
      if (fits.length) {
        const fit = fits[0];
        // Discard cross-record arithmetic supported only by repeated proportions.
        // A labelled measure such as a fee can still be approved by the user.
        if (fit.review === 'weak' && layout.axis === 'row'
          && !RATE_LABEL.test(layout.labels[field]) && !layout.aggregates[field]) {
          positions = [];
          return;
        }
        const total = layout.aggregates[field] === fit.rule.op;
        const name = layout.labels[field] || fieldName(layout.table, layout.axis, field);
        const index = layout.axis === 'column' ? columnLabel(field) : String(field + 1);
        const id = (layout.axis === 'column' ? 'col-' : 'row-') + index + '-' + (positions[0] + 1);
        const weight = (fit.review ? -50 : 0) + (total ? 500 : 0) + fit.tier * 3 + Math.min(fit.distinct, 12) +
          Math.min(fit.nonzero, 16) - (fit.misses.length ? 2 : 0);
        found.push({ id, axis: layout.axis, field, name, total, weight, distinct: fit.distinct,
          matches: fit.hits, exceptions: fit.misses, rules: fits.slice(0, MAX_CHOICES).map(f => f.rule),
          truncated: fits.length > MAX_CHOICES, review: fit.review });
      }
      positions = [];
    };
    for (let p = 0; p < layout.length; p++) {
      if (!Number.isFinite(v[p])) { flush(); continue; }
      // At an intersection, allow true range aggregates on either axis to compete.
      if (layout.cross[p] && !layout.aggregates[field]) {
        const gap = missingOutput(layout, field, p);
        if (gap) found.push(gap);
      }
      if (!layout.cross[p] || layout.aggregates[field]) positions.push(p);
    }
    flush();
  }
  return found;
}

export function analyze(table: Table, options: Options = {}): Plan {
  const permissive = options.policy === 'permissive';
  const candidates: Proposal[] = [];
  for (const axis of ['column', 'row'] as const) {
    if (options.axis && options.axis !== 'both' && options.axis !== axis) continue;
    const layout = new Layout(table, axis);
    const proposals = scan(layout, permissive);
    for (const f of repeatedBlocks(table, axis, layout.labels)) {
      if (permissive) f.rules = f.rules.slice(0, 1);
      candidates.push({ ...f, weight: 100 + Math.min(64, f.blocks!) });
    }
    for (const proposal of proposals) candidates.push(proposal);
  }
  candidates.sort((a, b) => b.weight - a.weight || a.matches[0] - b.matches[0]);
  const occupied = new Set<number>(), families: Family[] = [];
  for (const proposal of candidates) {
    const { weight: _, ...family } = proposal;
    family.matches = family.matches.filter(id => !occupied.has(id));
    family.exceptions = family.exceptions.filter(id => !occupied.has(id));
    if (!family.matches.length || (!family.total && family.matches.length < (permissive ? 2 : 3))) continue;
    family.matches.forEach(id => occupied.add(id));
    families.push(family);
  }
  // If two rules dispute the same exceptional cell, do not offer either repair.
  const disputes = new Set<number>();
  const seenExceptions = new Set<number>();
  for (const f of families) for (const id of f.exceptions) {
    if (seenExceptions.has(id)) disputes.add(id);
    seenExceptions.add(id);
  }
  for (const f of families) f.exceptions = f.exceptions.filter(id => !occupied.has(id) && !disputes.has(id));
  families.sort((a, b) => a.matches[0] - b.matches[0]);
  const withheld = replayGate(table, families, permissive);
  const active = families.filter(f => f.matches.length);
  const totals = new Map<number, Family[]>();
  for (const f of active) {
    const r = reconcile(table, f);
    if (r && !occupied.has(r.total) && !seenExceptions.has(r.total)) {
      f.reconciliation = r;
      if (!totals.has(r.total)) totals.set(r.total, []);
      totals.get(r.total)!.push(f);
    }
  }
  for (const linked of totals.values()) if (linked.length > 1) for (const f of linked) delete f.reconciliation;
  for (const f of active) if (!f.reconciliation)
    f.exceptions = f.exceptions.filter(id => table.values[id] != null);
  return { table, families: active, withheld };
}

export function infer(grid: Grid, options?: Options): Plan {
  return analyze(makeTable(grid), options);
}
