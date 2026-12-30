/**
 * Local recovery challenge. Only the saved values go to infer(). An independent
 * bounded parser reads a small algebra of Excel expressions AFTER reconstruction.
 * No workbook-code execution, links, string interpolation or dynamic evaluation.
 */
import { address, excel, indexOfCell, infer, roundTo, simulate } from '../core/index.js';
import type { Decisions, Table } from '../core/index.js';
import { readAnswerKey, readWorkbook } from './read.js';

export type RecoveryVerdict = 'passed' | 'on_constant' | 'edit_miss' | 'unverified' | 'cache_mismatch' | 'uninformative';
export interface RecoveryCheck {
  cell: string;
  proposed: string;
  original?: string;
  verdict: RecoveryVerdict;
  checks: number;
  witness?: {
    edits: { cell: string; before: number; after: number }[];
    original: number;
    proposed: number;
  };
}
export interface RecoveryScore {
  schema: 'aftercell/score/1';
  counts: {
    original: number; attempts: number; passed: number; pending: number; checks: number;
    on_constant: number; edit_miss: number; unverified: number; cache_mismatch: number;
    uninformative: number; missing: number; nonnumeric: number; budgetExceeded: boolean;
  };
  cells: RecoveryCheck[];
}

type Read = () => number;
type Node = Read | { range: number[] };
type Budget = { tokens: number; evaluations: number };
function requireTest(ok: boolean): asserts ok {
  if (!ok) throw new Error('Unsupported formula or check limit reached.');
}
function scalar(node: Node): Read {
  requireTest(typeof node === 'function');
  return node;
}
function finite(x: number): number {
  requireTest(Number.isFinite(x));
  return x;
}

class Parser {
  readonly refs = new Set<number>();
  private i = 0;
  private depth = 0;
  private src: string;
  cost = 0;
  constructor(src: string, private table: Table, private env: (number|null)[], private budget: Budget) {
    requireTest(!!src && src.length <= 4096);
    this.src = src.toUpperCase().trim().replace(/^=/,'');
  }
  private peek(): string {
    while (this.i < this.src.length && /\s/.test(this.src[this.i])) this.i++;
    return this.src[this.i] ?? '';
  }
  private match(pattern: RegExp): string {
    pattern.lastIndex = this.i;
    const value = pattern.exec(this.src)?.[0];
    if (!value) return '';
    this.i += value.length;
    return value;
  }
  private take(ch:string) {
    requireTest(this.peek() === ch);
    this.i++;
  }
  private ref(): number {
    const token = this.match(/\$?[A-Z]{1,3}\$?[1-9]\d*/y);
    return indexOfCell(token, this.table.width, this.table.height);
  }
  private consume(n = 1) {
    this.cost += n;
    this.budget.tokens -= n;
    requireTest(this.cost <= 8192 && this.budget.tokens >= 0);
  }
  private atom(): Node {
    this.consume();
    const c = this.peek();
    if (c === '(') {
      this.i++;
      const value = this.expr();
      this.take(')');
      return value;
    }
    if (c === '+' || c === '-') {
      this.i++;
      const a = scalar(this.expr(4));
      return () => c === '-' ? -a() : a();
    }
    const number = this.match(/(?:\d+\.?\d*|\.\d+)(?:E[+-]?\d+)?/y);
    if (number) {
      const n = finite(Number(number));
      return () => n;
    }
    const fn = this.match(/(?:SUM|AVERAGE|MIN|MAX|PRODUCT|ABS|ROUND)(?=\()/y);
    if (fn) {
      this.take('(');
      const args: Node[] = [this.expr()];
      while ([',',';'].includes(this.peek())) {
        this.i++;
        requireTest(args.length < 255);
        args.push(this.expr());
      }
      this.take(')');
      if (fn === 'ROUND') {
        requireTest(args.length === 2);
        const val = scalar(args[0]), digits = scalar(args[1]);
        return () => {
          const d = digits();
          requireTest(Number.isInteger(d) && Math.abs(d) <= 12);
          return roundTo(val(),d);
        };
      }
      if (fn === 'ABS') {
        requireTest(args.length === 1);
        const x = scalar(args[0]);
        return () => Math.abs(x());
      }
      const terms: Read[] = [];
      for (const arg of args) {
        if (typeof arg === 'function') terms.push(arg);
        else for (const ref of arg.range) if (this.env[ref] != null) terms.push(() => this.env[ref]!);
      }
      requireTest(terms.length > 0);
      return () => {
        let value = fn === 'MIN' ? Infinity : fn === 'MAX' ? -Infinity : fn === 'PRODUCT' ? 1 : 0;
        for (const term of terms) {
          const x = term();
          value = fn === 'MIN' ? Math.min(x,value) : fn === 'MAX' ? Math.max(x,value)
            : fn === 'PRODUCT' ? x * value : value + x;
        }
        return finite(fn === 'AVERAGE' ? value / terms.length : value);
      };
    }
    const first = this.ref();
    if (this.peek() !== ':') {
      requireTest(this.env[first] != null);
      this.refs.add(first);
      return () => this.env[first]!;
    }
    this.i++;
    this.peek();
    const stop = this.ref(), w = this.table.width;
    const r1 = Math.floor(first/w), r2 = Math.floor(stop/w), c1 = first%w, c2 = stop%w;
    this.consume((Math.abs(r2-r1)+1) * (Math.abs(c2-c1)+1));
    const range: number[] = [];
    for (let r = Math.min(r1,r2); r <= Math.max(r1,r2); r++) {
      for (let col = Math.min(c1,c2); col <= Math.max(c1,c2); col++) {
        range.push(r*w+col);
        this.refs.add(r*w+col);
      }
    }
    return { range };
  }
  private expr(min = 0): Node {
    requireTest(++this.depth <= 64);
    let x = this.atom();
    while (this.peek() === '%') {
      this.i++;
      this.consume();
      const v = scalar(x);
      x = () => v() / 100;
    }
    while (true) {
      const op = this.peek();
      const priority = op === '+' || op === '-' ? 1 : op === '*' || op === '/' ? 2 : op === '^' ? 3 : -1;
      if (priority < min) { this.depth--; return x; }
      this.i++;
      const a = scalar(x), b = scalar(this.expr(priority+1));
      x = () => {
        const left = a(), right = b();
        if (op === '^') requireTest(Math.abs(right) <= 16);
        return finite(op === '+' ? left + right : op === '-' ? left - right
          : op === '*' ? left * right : op === '/' ? left / right : left ** right);
      };
    }
  }
  parse(target: number) {
    const result = scalar(this.expr());
    requireTest(!this.peek() && !this.refs.has(target));
    return result;
  }
}

function same(a: number, b: number) {
  const diff = Math.abs(a-b);
  return diff < 0.0001 && diff <= Math.max(1e-8,1e-9 * Math.max(Math.abs(a),Math.abs(b)));
}
function bump(n: number, j: number) {
  return n + Math.max(1,Math.abs(n)*0.173) * (j%2 === 0 ? 1 : -1) + j*0.031;
}

function testCell(target: number, source: string, prediction: string, table: Table,
  env: (number|null)[], budget: Budget, record: RecoveryCheck): RecoveryVerdict {
  const a = new Parser(source,table,env,budget), b = new Parser(prediction,table,env,budget);
  const left = a.parse(target), right = b.parse(target);
  const truth = env[target]!;
  const keys = [...new Set([...a.refs,...b.refs])].filter(id => env[id] != null).sort((x,y)=>x-y);
  requireTest(keys.length > 0 && keys.length <= 512);
  budget.evaluations -= (a.cost + b.cost) * (keys.length+3);
  requireTest(budget.evaluations >= 0);
  if (!same(finite(left()),truth) || !same(finite(right()),truth)) return 'cache_mismatch';
  let changed = false;
  function trial(ids: number[], phase = 0) {
    const old = ids.map(id => env[id]!);
    try {
      ids.forEach((id,i) => { env[id] = bump(old[i],i+phase); });
      const original = finite(left()), proposed = finite(right());
      record.checks++;
      if (!same(original,proposed)) {
        record.witness = {
          edits:ids.map((id,i) => ({cell:address(id,table.width),before:old[i],after:env[id]!})),
          original, proposed,
        };
        return false;
      }
      changed ||= !same(original,truth);
      return true;
    } finally {
      ids.forEach((id,i) => { env[id] = old[i]; });
    }
  }
  for (const id of keys) if (!trial([id])) return 'edit_miss';
  if (!trial(keys,1) || !trial(keys,4)) return 'edit_miss';
  return changed ? 'passed' : 'uninformative';
}

/** Reconstruct from values first. Score local dependencies with trial edits
 * held out of inference. Decisions can change choices, but trial inputs are
 * intentionally ignored so the reference check starts at the cached values. */
export function scoreWorkbook(bytes: Uint8Array, sheetIndex = 0, decisions: Decisions = {}): RecoveryScore {
  const saved = readWorkbook(bytes, sheetIndex);
  const plan = infer(saved.grid);
  const state = simulate(plan, { ...decisions, edits: {} });
  const { table } = plan;
  const key = readAnswerKey(bytes,sheetIndex);
  const env = table.raw.map(v=>typeof v === 'number' ? v : null);
  const budget = { tokens:2_000_000, evaluations:30_000_000 };
  const counts: RecoveryScore['counts'] = {
    original:key.size, attempts:state.formulas.size, passed:0,
    pending:state.pending.reduce((sum,f) => sum + f.matches.length,0),
    checks:0, on_constant:0, edit_miss:0, unverified:0, cache_mismatch:0,
    uninformative:0, missing:saved.missing, nonnumeric:saved.cached-key.size, budgetExceeded:false,
  };
  const cells: RecoveryCheck[] = [];
  for (const [id,calc] of state.formulas) {
    const cell = address(id,table.width), proposed = excel(calc,table.width);
    const source = key.get(cell);
    const record: RecoveryCheck = {cell,proposed,checks:0,verdict:'on_constant'};
    if (source != null) {
      if (source && source.length <= 4096) record.original = '=' + source;
      if (budget.evaluations < 0 || budget.tokens < 0) record.verdict = 'unverified';
      else {
        try { record.verdict = testCell(id,source,proposed,table,env,budget,record); }
        catch { record.verdict = 'unverified'; }
      }
    }
    counts[record.verdict]++;
    counts.checks += record.checks;
    cells.push(record);
  }
  counts.budgetExceeded = budget.evaluations < 0 || budget.tokens < 0;
  return { schema:'aftercell/score/1', counts, cells };
}
