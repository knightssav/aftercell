import { columnLabel, near } from './table.js';
import { operation } from './expressions.js';
import type { Table } from './table.js';
import type { Axis, Op, Rule } from './expressions.js';
import type { Family } from './infer.js';

interface Patch {
  field: number;
  start: number;
  end: number;
  rule: Rule;
  nonzero: number;
  positions: number[];
}

/** Sparse price cards and repeated schedule blocks.
 *
 * A single mostly-zero row is weak evidence. Instead, pool support from
 * identically labelled, equally wide bands that all use the same *offsets*.
 * The coefficients must be visible inside each block, and must vary between
 * blocks. A local mismatch rejects that band rather than writing through it. */
export function repeatedBlocks(table: Table, axis: Axis, labels: string[]): Family[] {
  const horizontal = axis === 'row';
  const count = horizontal ? table.height : table.width;
  const length = horizontal ? table.width : table.height;
  if (count < 6 || length < 5) return [];
  const cell = (field: number, position: number) => horizontal
    ? field * table.width + position : position * table.width + field;
  const num = (field: number, position: number) => table.values[cell(field, position)];
  const buckets = new Map<string, Patch[]>();
  const names = labels.map((label, field) => {
    if (label) return label;
    for (let pos = 0; pos < Math.min(6, length); pos++) {
      const t = table.raw[cell(field, pos)];
      if (typeof t === 'string' && num(field, pos) == null && t.trim()) return t.trim().slice(0,120);
    }
    return '';
  });
  const occurrences = new Map<string, number>();
  for (const label of names) occurrences.set(label, (occurrences.get(label) || 0) + 1);

  for (let field = 1; field < count; field++) {
    const label = names[field];
    if (!label || occurrences.get(label)! < 3) continue;
    for (let p = 1; p < length;) {
      if (num(field, p) == null || num(field, p - 1) != null) { p++; continue; }
      const start = p;
      while (p < length && num(field, p) != null) p++;
      let end = p;
      if (end - start < 4) continue;
      // A contiguous line of headings may bound the band even when an export
      // has filled the spacer columns with zeros before its summary fields.
      for (let head = 0; head < Math.min(8, field); head++) {
        let stop = start;
        while (stop < end && num(head, stop) == null && String(table.raw[cell(head, stop)] ?? '').trim()) stop++;
        if (stop - start >= 4 && (stop === end || table.raw[cell(head, stop)] == null ||
          table.raw[cell(head, stop)] === '')) {
          end = stop;
          break;
        }
      }
      for (let d = 1; d <= Math.min(4, field); d++) {
        const a = field - d;
        for (let slot = Math.max(0, start - 5); slot < start; slot++) {
          const anchor = cell(a, slot), rate = table.values[anchor];
          if (rate == null || rate === 0 || Math.abs(rate) === 1) continue;

          const test = (op: Op, c?: number) => {
            let nonzero = 0;
            const positions: number[] = [];
            for (let i = start; i < end; i++) {
              const quantity = num(a, i), base = c == null ? 0 : num(c, i), target = num(field, i)!;
              if (quantity == null || base == null || !near(operation(op, quantity, rate, base), target)) return;
              if (target) nonzero++;
              if (quantity && target && (c == null || base)) positions.push(i);
            }
            const key = JSON.stringify([label, start, end, d, slot, op, c == null ? 0 : field - c]);
            if (!buckets.has(key)) buckets.set(key, []);
            buckets.get(key)!.push({ field, start, end, rule: { op, a, anchor, c }, nonzero, positions });
          };
          test('fixedRate');
          for (let c = a + 1; c < field; c++) {
            test('plusRateProduct', c);
            test('minusRateProduct', c);
            test('rateProductLess', c);
          }
        }
      }
    }
  }

  const families = new Map<string, Family>();
  for (const items of buckets.values()) {
    const active = items.filter(x => x.positions.length && x.nonzero);
    const useful = active.flatMap(p => p.positions);
    if (active.length < 3 || useful.length < 6 || new Set(useful).size < 3) continue;
    if (new Set(active.map(x => table.values[x.rule.anchor!])).size < 3) continue;
    const spacing = active[1].field - active[0].field;
    for (const { field, start, end, rule, positions } of items) {
      // A wholly empty response is usable only inside an unbroken regular sequence.
      if (!positions.length && !(field > active[0].field && field < active.at(-1)!.field
        && items.every((item, i) => !i || item.field - items[i-1].field === spacing))) continue;
      const name = names[field];
      const index = horizontal ? String(field + 1) : columnLabel(field);
      const id = 'block-' + (horizontal ? 'row-' : 'col-') + index + '-' + (start + 1);
      const current = families.get(id);
      if (current) {
        if (current.rules.length < 8) current.rules.push(rule);
        else current.truncated = true;
        current.blocks = Math.min(current.blocks!, active.length);
        continue;
      }
      const matches = Array.from({ length: end - start }, (_, i) => cell(field, start + i));
      families.set(id, { id, name, axis, field, matches, exceptions: [], rules: [rule],
        total: false, truncated: false, blocks: active.length,
        distinct: new Set(matches.map(i => table.values[i]).filter(x => x !== 0)).size });
    }
  }
  return [...families.values()];
}
