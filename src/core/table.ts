/** Immutable observations. New calculations and corrections live outside this array. */
export type Raw = string | number | null;
export type Grid = readonly (readonly Raw[])[];
export type NumberStyle = 'number' | 'percent' | 'money';
export interface Format {
  style: NumberStyle;
  places: number;
  symbol: string;
  grouped: boolean;
  /** Explicit decimals in text are evidence for rounding. Cached numbers are exact. */
  explicit: boolean;
}
export interface Table {
  height: number;
  width: number;
  raw: readonly Raw[];
  values: readonly (number | null)[];
  formats: readonly (Format | null)[];
}

export const LIMITS = { rows: 5000, columns: 256, cells: 150000, text: 32767, bytes: 12 * 1024 * 1024 };
export const dimensionError = 'Select a smaller table (up to 5,000 rows, 256 columns and 150,000 cells).';

export function columnLabel(index: number): string {
  if (!Number.isSafeInteger(index) || index < 0) throw new RangeError('Invalid column');
  let s = '';
  for (let n = index + 1; n; n = Math.floor((n - 1) / 26))
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

export function address(id: number, width: number): string {
  if (!Number.isInteger(id) || id < 0 || !(width > 0)) throw new RangeError('Invalid cell');
  return columnLabel(id % width) + (Math.floor(id / width) + 1);
}

export function indexOfCell(a1: string, width: number, height = LIMITS.rows): number {
  const m = /^\$?([a-z]{1,3})\$?([1-9]\d{0,6})$/i.exec(a1.trim());
  if (!m) throw new Error('Use a cell address such as B3.');
  let c = 0;
  for (const ch of m[1].toUpperCase()) c = c * 26 + ch.charCodeAt(0) - 64;
  const r = Number(m[2]);
  if (c > width || r > height) throw new RangeError('Cell outside the table.');
  return (r - 1) * width + c - 1;
}

function places(n: number): number {
  const [base, exp = '0'] = String(n).split('e');
  return Math.min(12, Math.max(0, (base.split('.')[1]?.length ?? 0) - Number(exp)));
}

export function parseNumber(raw: Raw): { value: number; format: Format } | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) throw new Error('Use finite numbers only.');
    return { value: raw, format: { style: 'number', places: places(raw), symbol: '', grouped: false, explicit: false } };
  }
  if (!raw || raw.length > 100) return null;
  let s = raw.trim().replace(/\u2212/g, '-').replace(/[\u00a0\u2009\u202f]/g, ' ');
  let negative = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  const m = /^([+-]?)\s*([$£€¥₹]?)\s*([+-]?)((?:\d{1,3}(?:,\d{3})+|\d{1,3}(?: \d{3})+|\d+)(?:\.\d*)?|\.\d+)([Ee][+-]?\d+)?\s*(%?)$/.exec(s);
  if (!m || (m[1] && m[3]) || (negative && (m[1] || m[3])) || (m[2] && m[6])) return null;
  // Leading zeros often mark an identifier. Keep long integers as text to avoid Excel truncation.
  if (/^0\d/.test(m[4])) return null;
  const digits = m[4].replace(/[, ]/g, '');
  if (digits.replace('.', '').replace(/^0+/, '').length > 15) return null;
  const percent = !!m[6];
  const sign = negative || m[1] === '-' || m[3] === '-' ? -1 : 1;
  const value = sign * Number(digits + (m[5] ?? '')) / (percent ? 100 : 1);
  if (!Number.isFinite(value)) return null;
  return { value, format: {
    style: percent ? 'percent' : m[2] ? 'money' : 'number',
    places: Math.min(12, m[5] ? places(value) : (digits.split('.')[1] || '').length),
    symbol: m[2], grouped: /[, ]/.test(m[4]), explicit: true,
  } };
}

export function makeTable(grid: Grid): Table {
  if (!Array.isArray(grid) || !grid.length || !grid.every(Array.isArray)) throw new Error('Provide a table of rows.');
  if (grid.length > LIMITS.rows) throw new Error(dimensionError);
  const height = grid.length, width = Math.max(...grid.map(row => row.length));
  if (!width) throw new Error('The table is empty.');
  if (width > LIMITS.columns || width * height > LIMITS.cells) throw new Error(dimensionError);
  const raw: Raw[] = [], values: (number | null)[] = [], formats: (Format | null)[] = [];
  for (const row of grid) {
    for (let col = 0; col < width; col++) {
      const v: Raw = row[col] ?? null;
      if (v !== null && typeof v !== 'number' && typeof v !== 'string')
        throw new Error('Each cell must be text, a number or empty.');
      if (typeof v === 'string' && v.length > LIMITS.text) throw new Error('A cell has more than 32,767 characters.');
      const n = parseNumber(v);
      raw.push(v);
      values.push(n?.value ?? null);
      formats.push(n ? Object.freeze(n.format) : null);
    }
  }
  return Object.freeze({ width, height, raw: Object.freeze(raw), values: Object.freeze(values),
    formats: Object.freeze(formats) });
}

export function gridFromTable(table: Table): Raw[][] {
  const rows: Raw[][] = [];
  for (let i = 0; i < table.raw.length; i += table.width) rows.push(table.raw.slice(i, i + table.width));
  return rows;
}

export function display(n: number, format?: Format | null): string {
  if (!Number.isFinite(n)) return 'Undefined';
  const scale = format?.style === 'percent' ? 100 : 1;
  const x = n * scale;
  const fixed = format?.style === 'money' || format?.explicit;
  const min = fixed ? Math.min(8, format?.places ?? 0) : 0;
  const max = Math.max(min, Math.min(8, places(Number(x.toPrecision(13)))));
  const digits = Math.abs(x).toLocaleString('en-US', {
    useGrouping: format?.grouped ?? true, minimumFractionDigits: min, maximumFractionDigits: max,
  });
  return (x < 0 ? '−' : '') + (format?.symbol || '') + digits + (scale === 100 ? '%' : '');
}

/** Relative check with a cap, so cents on large balances still matter. */
export function near(a: number, b: number): boolean {
  return Number.isFinite(a) && Number.isFinite(b)
    && Math.abs(a - b) <= Math.min(1e-5, 1e-11 * Math.max(Math.abs(a), Math.abs(b), 1e-4));
}
