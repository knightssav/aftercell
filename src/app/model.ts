import { address, answer, display, evaluate, fieldName, formulaAt, infer, instantiate,
  near, parseNumber, probe, selected, simulate } from '../core/index.js';
import type { Choice, Decisions, Family, Grid, Plan, Probe, State } from '../core/index.js';
import type { Scan } from '../ocr/recognize.js';

export interface Input {
  grid: Grid;
  name: string;
  sample?: string;
  image?: string;
  scan?: Scan;
  quiz?: { bytes: Uint8Array; index: number };
  note?: string;
}
export type View = 'model' | 'source' | 'rules';
export type Panel =
  | { type: 'rule'; family: Family; question: Probe | null }
  | { type: 'cell'; id: number }
  | { type: 'exception'; id: number; family: Family }
  | { type: 'preview'; question: Probe; index: number; family: Family }
  | { type: 'impact'; origin: number }
  | { type: 'intro' };

export function naturalName(name: string) {
  return /^[A-Z][a-z]/.test(name) ? name[0].toLowerCase() + name.slice(1) : name;
}

export class Model {
  plan: Plan;
  second?: { name: string; grid: Grid };
  state: State;
  decisions: Decisions = {};
  undo: Decisions[] = [];
  redo: Decisions[] = [];
  panel: Panel = { type: 'intro' };
  view: View = 'model';
  page = 0;
  readonly pageSize = 48;
  readonly byId = new Map<string, Family>();
  readonly byCell = new Map<number, Family>();
  readonly exceptions = new Map<number, Family>();

  constructor(readonly input: Input) {
    this.plan = infer(input.grid);
    this.state = simulate(this.plan);
    for (const f of this.plan.families) {
      this.byId.set(f.id, f);
      for (const id of f.matches) this.byCell.set(id, f);
      for (const id of f.exceptions) this.exceptions.set(id, f);
    }
    this.overview();
  }
  get table() { return this.plan.table; }
  get pages() { return Math.ceil(this.table.height / this.pageSize); }
  addr(id: number) { return address(id, this.table.width); }
  format(id: number) {
    const source = this.exceptions.get(id)?.matches[0];
    return this.table.formats[id] ?? (source == null ? null : this.table.formats[source]);
  }
  text(id: number, v?: number | null) {
    if (v === undefined) v = this.state.values[id];
    return v == null ? String(this.table.raw[id] ?? '') : display(v, this.format(id));
  }
  short(id: number, value: number) {
    const fmt = this.format(id);
    return display(value, fmt ? { ...fmt, explicit: false, places: 0, grouped: true } : null);
  }
  heading(id: number) { return fieldName(this.table, 'column', id % this.table.width); }
  row(id: number) { return fieldName(this.table, 'row', Math.floor(id / this.table.width)); }
  recipe(f: Family, index = 0, id?: number) { return formulaAt(this.plan, f, index, id); }
  expect(f: Family, id: number) {
    const pick = selected(f, this.decisions);
    if (typeof pick !== 'number') return null;
    return evaluate(instantiate(f.rules[pick], id, f.axis, this.table.width), this.state.values);
  }

  /** A human-readable name for a proportional rule when possible. Always show Excel as well. */
  describe(f: Family, index: number, focus?: number): string {
    const rule = f.rules[index], from = fieldName(this.table, f.axis, rule.a);
    if (rule.op === 'scale') {
      const k = rule.factor!;
      const noun = naturalName(from);
      if (k < 1) return display(Number((k * 100).toPrecision(8))) + '% of ' + noun;
      if (/^(tickets|units|days|hours|seats|items|boxes|orders|nights|miles|visits|users|people)$/i.test(from)
        && this.table.formats[f.matches[0]]?.style === 'money') {
        const unit = noun === 'boxes' ? 'box' : noun === 'people' ? 'person' : noun.slice(0, -1).toLowerCase();
        return this.short(f.matches[0], k) + ' per ' + unit;
      }
      return this.short(f.matches[0], k) + ' × ' + from;
    }
    const to = rule.b == null ? '' : fieldName(this.table, f.axis, rule.b);
    const symbols: Record<string, string> = { multiply: '×', divide: '÷', subtract: '−', add: '+' };
    if (symbols[rule.op]) return [from, symbols[rule.op], to].join(' ');
    if (rule.op === 'sum') return 'Sum the range';
    if (rule.op === 'mean') return 'Average the range';
    return this.recipe(f, index, focus);
  }

  moveTo(id: number) {
    this.page = Math.floor(id / this.table.width / this.pageSize);
  }
  focusRule(f: Family) {
    const question = probe(this.plan, f, this.decisions, this.state);
    this.panel = { type: 'rule', family: f, question };
    this.moveTo(question?.target ?? f.matches[0]);
  }
  focusCell(id: number) {
    const exception = this.exceptions.get(id);
    if (exception && !this.state.repaired.has(id) && !this.state.kept.has(id)) {
      this.panel = { type: 'exception', family: exception, id };
    } else {
      const f = this.byCell.get(id);
      if (f && selected(f, this.decisions) == null) { this.focusRule(f); return; }
      this.panel = { type: 'cell', id };
    }
    this.moveTo(id);
  }
  overview() {
    if (this.state.pending.length) this.focusRule(this.state.pending[0]);
    else {
      const exception = [...this.exceptions.keys()].find(id => !this.state.repaired.has(id) && !this.state.kept.has(id));
      if (exception != null) this.focusCell(exception);
      else if (this.state.edits.size) this.panel = { type: 'impact', origin: [...this.state.edits.keys()].at(-1)! };
      else this.panel = { type: 'intro' };
    }
  }
  reset() {
    this.commit({});
    this.page = 0;
    this.view = 'model';
    this.overview();
  }
  private commit(d: Decisions) {
    const state = simulate(this.plan, d);
    this.undo.push(this.decisions);
    if (this.undo.length > 60) this.undo.shift();
    this.redo = [];
    this.state = state;
    this.decisions = d;
  }
  history(back: boolean) {
    const from = back ? this.undo : this.redo, to = back ? this.redo : this.undo;
    const next = from.pop();
    if (next) {
      to.push(this.decisions);
      this.decisions = next;
      this.state = simulate(this.plan, next);
      this.overview();
    }
  }
  applyBranch(index: number, value: number) {
    if (this.panel.type !== 'rule' || !this.panel.question) return;
    const { family, question } = this.panel;
    const edits = { ...this.decisions.edits };
    if (near(value, this.table.values[question.input]!)) delete edits[this.addr(question.input)];
    else edits[this.addr(question.input)] = value;
    this.commit({ ...this.decisions, choices: { ...this.decisions.choices, [family.id]: index }, edits });
    this.view = 'model';
    this.moveTo(question.input);
    this.panel = { type: 'impact', origin: question.input };
  }
  choose(f: Family, pick: Choice) {
    const current = this.panel;
    const q = current.type === 'rule' && current.family === f ? current.question : null;
    const edits = { ...this.decisions.edits };
    const repairs = new Set(this.decisions.repair);
    for (const id of f.matches) delete edits[this.addr(id)];
    for (const id of f.exceptions) repairs.delete(this.addr(id));
    this.commit({ ...this.decisions, choices: { ...this.decisions.choices, [f.id]: pick }, edits, repair: [...repairs] });
    if (this.view === 'rules') this.view = 'model';
    if (q && typeof pick === 'number' && !this.state.pending.length && answer(q, q.outputs[pick]) === pick) {
      this.panel = { type: 'preview', question: q, family: f, index: pick };
    } else if (!this.state.pending.length) this.focusCell(f.matches[0]);
    else this.overview();
  }
  keepPending() {
    const choices = { ...this.decisions.choices };
    for (const f of this.state.pending) choices[f.id] = 'values';
    this.commit({ ...this.decisions, choices });
    this.overview();
  }
  edit(id: number, input: string | number) {
    const parsed = parseNumber(input);
    if (!parsed) throw new Error('Enter a number, such as 75, $75.00 or 12%.');
    const edits = { ...this.decisions.edits };
    if (near(parsed.value, this.table.values[id]!)) delete edits[this.addr(id)];
    else edits[this.addr(id)] = parsed.value;
    this.commit({ ...this.decisions, edits });
    this.view = 'model';
    this.moveTo(id);
    this.panel = { type: 'impact', origin: id };
  }
  keep(id: number) {
    const keep = new Set(this.decisions.keep);
    keep.add(this.addr(id));
    this.commit({ ...this.decisions, keep: [...keep] });
    this.overview();
  }
  repair(id: number, enabled: boolean) {
    const repair = new Set(this.decisions.repair), edits = { ...this.decisions.edits };
    if (enabled) repair.add(this.addr(id));
    else repair.delete(this.addr(id));
    delete edits[this.addr(id)];
    this.commit({ ...this.decisions, repair: [...repair], keep: this.decisions.keep?.filter(a => a !== this.addr(id)), edits });
    this.view = 'model';
    this.focusCell(id);
  }
}
