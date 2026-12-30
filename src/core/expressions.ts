import { address } from './table.js';

export type Axis = 'column' | 'row';
export const OPERATIONS = [
  'sum', 'mean', 'min', 'max', 'add', 'subtract', 'multiply', 'divide', 'growth',
  'margin', 'markup', 'discount', 'scale', 'change', 'trend', 'running', 'roll',
  'fixedRate', 'fixedDiscount', 'fixedMarkup', 'plusRateProduct', 'minusRateProduct', 'rateProductLess',
  'lessTwo', 'addSubtract', 'productPlus', 'productMinus', 'productDiscount', 'productMarkup',
] as const;
export type Op = typeof OPERATIONS[number];

/** Fields are column numbers for a column family, row numbers for a row family.
 * A range is inclusive. An anchor is a flat, absolute cell index. */
export interface Rule {
  op: Op;
  a: number;
  b?: number;
  c?: number;
  factor?: number;
  anchor?: number;
  digits?: number;
}

export interface Calculation {
  op: Op;
  refs: number[];
  factor?: number;
  digits?: number;
}

/** Commercial rounding, symmetric at negative ties. */
export function roundTo(x: number, places: number): number {
  const m = 10 ** places;
  const t = Math.abs(x) * m;
  if (t > 1e15) return x;
  return Math.sign(x) * Math.floor(t + 0.5 + Number.EPSILON * t) / m;
}

export function ranged(op: Op): boolean {
  return op === 'sum' || op === 'mean' || op === 'max' || op === 'min';
}

export function anchored(op: Op): boolean {
  return op === 'fixedRate' || op === 'fixedDiscount' || op === 'fixedMarkup'
    || op === 'plusRateProduct' || op === 'minusRateProduct' || op === 'rateProductLess';
}

export function previous(op: Op): boolean {
  return op === 'change' || op === 'trend' || op === 'running' || op === 'roll';
}

/** Every edge goes to a lower row-major cell ID. This also prevents cycles at intersections. */
export function instantiate(rule: Rule, target: number, axis: Axis, width: number): Calculation {
  const step = axis === 'column' ? 1 : width;
  const stride = axis === 'column' ? width : 1;
  const start = axis === 'column' ? target - target % width : target % width;
  const first = start + rule.a * step;
  const refs = [first];
  if (ranged(rule.op)) {
    for (let k = rule.a + 1; k <= rule.b!; k++) refs.push(start + k * step);
  } else if (anchored(rule.op)) refs.push(rule.anchor!);
  else if (rule.op === 'change' || rule.op === 'trend') refs.push(first - stride);
  else if (rule.op === 'running' || rule.op === 'roll') {
    if (rule.op === 'roll') refs.push(start + rule.b! * step);
    refs.push(target - stride);
  } else if (rule.b != null) refs.push(start + rule.b * step);
  if (rule.c != null) refs.push(start + rule.c * step);
  if (refs.some(id => !Number.isInteger(id) || id < 0 || id >= target))
    throw new Error('A proposed formula would contain a forward reference.');
  return { op: rule.op, refs, factor: rule.factor, digits: rule.digits };
}

export function operation(op: Op, a: number, b: number, c: number, factor?: number): number {
  switch (op) {
    case 'sum': case 'min': case 'max': return a;
    case 'mean': return a / b;
    case 'add': case 'running': return a + b;
    case 'subtract': case 'change': return a - b;
    case 'multiply': case 'fixedRate': return a * b;
    case 'divide': return a / b;
    case 'growth': case 'trend': return (a - b) / b;
    case 'margin': return (a - b) / a;
    case 'markup': case 'fixedMarkup': return a * (1 + b);
    case 'discount': case 'fixedDiscount': return a * (1 - b);
    case 'roll': return c + a - b;
    case 'plusRateProduct': return c + a * b;
    case 'minusRateProduct': return c - a * b;
    case 'rateProductLess': return a * b - c;
    case 'scale': return a * factor!;
    case 'lessTwo': return a - b - c;
    case 'addSubtract': return a + b - c;
    case 'productPlus': return a * b + c;
    case 'productMinus': return a * b - c;
    case 'productDiscount': return a * b * (1 - c);
    case 'productMarkup': return a * b * (1 + c);
  }
}

export function evaluate(calc: Calculation, numbers: readonly (number | null)[]): number | null {
  const { op, refs } = calc;
  let result: number;
  if (ranged(op)) {
    let x = op === 'min' ? Infinity : op === 'max' ? -Infinity : 0, n = 0;
    for (const ref of refs) {
      const v = numbers[ref];
      if (v == null) continue;
      n++;
      x = op === 'min' ? Math.min(x, v) : op === 'max' ? Math.max(x, v) : x + v;
    }
    if (!n) return null;
    result = operation(op, x, n, 0);
  } else {
    const a = numbers[refs[0]], b = refs.length > 1 ? numbers[refs[1]] : 0;
    const c = refs.length > 2 ? numbers[refs[2]] : 0;
    if (a == null || b == null || c == null) return null;
    result = operation(op, a, b, c, calc.factor);
  }
  if (calc.digits !== undefined) result = roundTo(result, calc.digits);
  return Number.isFinite(result) ? result : null;
}

export function excel(calc: Calculation, width: number): string {
  const [a, original, c] = calc.refs.map(id => address(id, width));
  const b = anchored(calc.op) ? original.replace(/^([A-Z]+)(\d+)$/, '$$$1$$$2') : original;
  const last = address(calc.refs[calc.refs.length - 1], width);
  let f: string;
  switch (calc.op) {
    case 'sum': f = 'SUM(' + a + ':' + last + ')'; break;
    case 'mean': f = 'AVERAGE(' + a + ':' + last + ')'; break;
    case 'min': f = 'MIN(' + a + ':' + last + ')'; break;
    case 'max': f = 'MAX(' + a + ':' + last + ')'; break;
    case 'add': f = a + '+' + b; break;
    case 'subtract': case 'change': f = a + '-' + b; break;
    case 'multiply': case 'fixedRate': f = a + '*' + b; break;
    case 'divide': f = a + '/' + b; break;
    case 'growth': case 'trend': f = '(' + a + '-' + b + ')/' + b; break;
    case 'margin': f = '(' + a + '-' + b + ')/' + a; break;
    case 'markup': case 'fixedMarkup': f = a + '*(1+' + b + ')'; break;
    case 'discount': case 'fixedDiscount': f = a + '*(1-' + b + ')'; break;
    case 'scale': f = a + '*' + calc.factor; break;
    case 'running': f = b + '+' + a; break;
    case 'lessTwo': f = a + '-' + b + '-' + c; break;
    case 'addSubtract': f = a + '+' + b + '-' + c; break;
    case 'productPlus': f = a + '*' + b + '+' + c; break;
    case 'productMinus': f = a + '*' + b + '-' + c; break;
    case 'productDiscount': f = a + '*' + b + '*(1-' + c + ')'; break;
    case 'productMarkup': f = a + '*' + b + '*(1+' + c + ')'; break;
    case 'roll': f = c + '+' + a + '-' + b; break;
    case 'plusRateProduct': f = c + '+' + a + '*' + b; break;
    case 'minusRateProduct': f = c + '-' + a + '*' + b; break;
    case 'rateProductLess': f = a + '*' + b + '-' + c; break;
  }
  return '=' + (calc.digits == null ? f : 'ROUND(' + f + ',' + calc.digits + ')');
}
