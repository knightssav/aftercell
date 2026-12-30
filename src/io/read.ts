import { strFromU8, unzipSync } from 'fflate';
import { DOMParser } from '@xmldom/xmldom';
import type { Document, Element } from '@xmldom/xmldom';
import { address, columnLabel, dimensionError, indexOfCell, LIMITS } from '../core/table.js';
import type { Raw } from '../core/table.js';

const MAX_EXPANDED = 36 * 1024 * 1024;
const sheetPath = /^xl\/worksheets\/[A-Za-z0-9_. -]+\.xml$/;
const include = new Set(['xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/sharedStrings.xml']);

function parseXml(buf: Uint8Array | undefined): Document {
  if (!buf) throw new Error('Incomplete XLSX archive.');
  const body = strFromU8(buf);
  if (/<!DOCTYPE|<!ENTITY/i.test(body)) throw new Error('Unsupported XML declarations.');
  return new DOMParser({
    onError(level) { if (level !== 'warning') throw new Error('Invalid spreadsheet XML.'); },
  }).parseFromString(body, 'application/xml');
}

function tagged(node: Document | Element, name: string): Element[] {
  return Array.from(node.getElementsByTagNameNS('*', name));
}
function excelText(node: Element): string {
  return tagged(node, 't').map(t => t.textContent ?? '').join('')
    .replace(/_x([a-fA-F0-9]{4})_/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

export interface Imported {
  grid: Raw[][];
  sheetNames: string[];
  sheetIndex: number;
  cached: number;
  missing: number;
  errors: number;
}

/** Extract cached observations only. Never follow links or evaluate source formulas. */
export function readWorkbook(bytes: Uint8Array, sheetIndex = 0): Imported {
  return decode(bytes, sheetIndex);
}

/** Used only for the optional recovery test, after building a model from values. */
export function readAnswerKey(bytes: Uint8Array, sheetIndex: number) {
  const key = new Map<string, string>();
  decode(bytes, sheetIndex, key);
  return key;
}

interface Shared {
  formula: string;
  origin: string;
  region: string;
}

function position(s: string) {
  const id = indexOfCell(s, LIMITS.columns);
  return { r:Math.floor(id / LIMITS.columns), c:id % LIMITS.columns };
}

/** Translate the A1 references supported by the challenge parser. Relative
 * axes move with each follower. Absolute axes keep their original positions.
 * Ambiguous or unsupported Excel syntax is deliberately left unscored. */
export function translateShared(master: Shared, target: string) {
  const { formula, region } = master;
  if (!formula || formula.length > 4096 || /[!"'[\]{}]/.test(formula)) return '';
  try {
    const origin = position(master.origin), at = position(target);
    const [first,last = first] = region.split(':').map(position);
    if ([origin,at].some(p=>p.r<first.r || p.c<first.c || p.r>last.r || p.c>last.c)) return '';
    const token = /(?<![A-Z0-9_.$])(\$?)([A-Z]{1,3})(\$?)([1-9]\d*)(?![A-Z0-9_.(])/gi;
    return formula.replace(token, (_, fixedCol, col, fixedRow, row) => {
      const ref = position(col + row);
      const r = ref.r + (fixedRow ? 0 : at.r - origin.r);
      const c = ref.c + (fixedCol ? 0 : at.c - origin.c);
      if (r < 0 || c < 0 || r >= LIMITS.rows || c >= LIMITS.columns) throw new RangeError();
      return fixedCol + columnLabel(c) + fixedRow + (r+1);
    });
  } catch { return ''; }
}

function decode(bytes: Uint8Array, sheetIndex: number, key?: Map<string, string>): Imported {
  if (bytes.length > LIMITS.bytes) throw new Error('Choose an XLSX file under 12 MB.');
  let total = 0, entries = 0;
  const seen = new Set<string>();
  const files = unzipSync(bytes, {
    filter({ name, originalSize }) {
      if (++entries > 2048) throw new Error('Too many parts in workbook.');
      if (!include.has(name) && !sheetPath.test(name)) return false;
      if (seen.has(name)) throw new Error('Duplicate workbook part.');
      seen.add(name);
      total += originalSize;
      if (total > MAX_EXPANDED) throw new Error('Workbook expands to more than 36 MB. Export a smaller table as CSV.');
      return true;
    },
  });
  const book = parseXml(files['xl/workbook.xml']);
  const targets = new Map<string, string>();
  const rels = parseXml(files['xl/_rels/workbook.xml.rels']);
  for (const item of tagged(rels, 'Relationship')) {
    if (item.getAttribute('TargetMode') === 'External') continue;
    const target = item.getAttribute('Target') ?? '';
    const path = target.startsWith('/') ? target.slice(1) : 'xl/' + target;
    if (sheetPath.test(path)) targets.set(item.getAttribute('Id') ?? '', path);
  }
  const list = tagged(book, 'sheet').filter(sheet => targets.has(sheet.getAttribute('r:id') ?? ''));
  if (!list.length) throw new Error('No supported worksheet.');
  const sheet = list[sheetIndex];
  if (!sheet) throw new Error('Choose an available worksheet.');
  const sheetNames = list.map((item, i) => item.getAttribute('name') || 'Sheet ' + (i + 1));
  const path = targets.get(sheet.getAttribute('r:id')!)!;
  const strings = files['xl/sharedStrings.xml'] ? tagged(parseXml(files['xl/sharedStrings.xml']), 'si').map(excelText) : [];
  const doc = parseXml(files[path]);
  let cached = 0, missing = 0, errors = 0, w = 0, h = 0;
  const result = new Map<number, Raw>();
  const master = new Map<string, Shared | null>();
  const related = new Map<string,string>();
  const cells = tagged(doc, 'c');
  if (cells.length > LIMITS.cells * 2) throw new Error(dimensionError);
  for (const cell of cells) {
    const t = cell.getAttribute('t') ?? 'n';
    const value = tagged(cell, 'v')[0]?.textContent;
    const formula = tagged(cell, 'f')[0];
    const wasFormula = !!formula;
    const kind = formula?.getAttribute('t');
    const group = kind === 'shared' ? formula.getAttribute('si') : null;
    if (key && group && formula.textContent) {
      master.set(group, master.has(group) ? null : {
        formula: formula.textContent, origin:cell.getAttribute('r') ?? '', region:formula.getAttribute('ref') ?? '',
      });
    }
    if (wasFormula && (value == null || value === '')) { missing++; continue; }
    if (wasFormula) cached++;
    let raw: Raw = null;
    if (t === 'e') { errors++; raw = value ?? '#ERROR'; }
    else if (t === 'inlineStr') raw = excelText(cell);
    else if (value == null || value === '') continue;
    else if (t === 's') {
      raw = strings[Number(value)];
      if (raw == null) throw new Error('Missing shared text in workbook.');
    } else if (t === 'b') raw = value === '1' ? 'TRUE' : 'FALSE';
    else if (t === 'n') {
      raw = Number(value);
      if (!Number.isFinite(raw)) throw new Error('Invalid number in workbook.');
    } else raw = value;
    if (raw === '') continue;
    let id: number;
    try { id = indexOfCell(cell.getAttribute('r') ?? '', LIMITS.columns); }
    catch { throw new Error(dimensionError); }
    h = Math.max(h, Math.floor(id / LIMITS.columns) + 1);
    w = Math.max(w, id % LIMITS.columns + 1);
    if (w * h > LIMITS.cells) throw new Error(dimensionError);
    if (result.has(id)) throw new Error('Duplicate cell address in worksheet.');
    result.set(id, raw);
    if (key && wasFormula && typeof raw === 'number') {
      const text = formula.textContent ?? '';
      // Include unsupported formulas in the denominator. Shared formulas
      // are expanded separately after reading all masters, even out of order.
      const location = address(id,LIMITS.columns);
      key.set(location, !kind || kind === 'normal' ? text : '');
      if (group) related.set(location,group);
    }
  }
  if (key) {
    let remaining = 8_000_000;
    for (const [location, group] of related) {
      const basis = master.get(group);
      if (!basis || remaining < basis.formula.length) continue;
      remaining -= basis.formula.length;
      key.set(location,translateShared(basis,location));
    }
  }
  const grid = Array.from({ length: h }, (_, r) =>
    Array.from({ length: w }, (_, c) => result.get(r * LIMITS.columns + c) ?? null));
  return { grid, sheetNames, sheetIndex, cached, missing, errors };
}
