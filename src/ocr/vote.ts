import { near, parseNumber } from '../core/table.js';
import type { Raster } from './segment.js';

export interface Guess { text: string; confidence: number }

/** Change the aspect ratio slightly. One additional copy of a thin stroke can
 * change how the line recognizer segments tightly packed digits. */
export function widen(bitmap: Raster, ratio: number): Raster {
  const width = Math.floor(bitmap.width * ratio);
  const pixels = new Uint8Array(width * bitmap.height);
  for (let y = 0; y < bitmap.height; y++) {
    for (let i = 0; i < width; i++)
      pixels[y * width + i] = bitmap.pixels[y * bitmap.width + Math.floor(i / ratio)];
  }
  return { pixels, width, height: bitmap.height };
}

// Accept formatting cleanups only when the result has a conventional US grouping.
function candidate(raw: string) {
  const t = raw.trim().replace(/\s*([,.])\s*/g, '$1');
  if (/^[-+($£€¥\s]*\d{1,3}(\.\d{3})+\.\d{1,2}\)?$/.test(t))
    return t.slice(0, t.lastIndexOf('.')).replace(/\./g, ',') + t.slice(t.lastIndexOf('.'));
  return t;
}

export function looksNumeric(s: string) {
  return !!parseNumber(s) || (/^[0-9\s,.£¥€$+%()-]*[A-Za-z]?[0-9\s,.£¥€$+%()-]*$/.test(s) && /[\d%$£¥€]/.test(s));
}

function kind(s: string) {
  const parsed = parseNumber(s);
  if (!parsed) return '';
  return (parsed.format.symbol || parsed.format.style) + '-' + parsed.format.places;
}

/** Determine formatting from a column of independent OCR readings. No value is
 * synthesized by multiplying other cells. A second reading remains inspectable. */
export function commonFormat(rows: Guess[][]) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const kinds = new Set(row.map(v => kind(candidate(v.text))));
    for (const k of kinds) {
      if (!k) continue;
      const recognized = row.filter(v => kind(candidate(v.text)) === k && v.confidence > 30).length;
      const marked = !k.startsWith('number-') && recognized >= 2;
      const votes = 1 + (kind(row[0].text) === k ? 0.4 : 0) + (marked ? 0.7 : 0);
      counts.set(k, (counts.get(k) || 0) + votes);
    }
  }
  const winner = [...counts].sort((a, b) => b[1] - a[1])[0];
  return winner && winner[1] >= Math.max(2, rows.length * 0.75) ? winner[0] : '';
}

export function vote(reads: Guess[], common: string): Guess & { alternate?: string } {
  const original = reads[0];
  if (reads.length === 1) return original;
  const groups = new Map<string, { text: string; confidence: number; score: number; n: number }>();
  for (let i = 0; i < reads.length; i++) {
    const { confidence } = reads[i];
    const text = candidate(reads[i].text);
    const parsed = parseNumber(text);
    if (!parsed) continue;
    const group = groups.get(text) || { text, confidence: 0, score: 0, n: 0 };
    group.score += 0.20 + (confidence / 100) ** 1.5 + (i === 0 ? 0.25 : 0);
    group.confidence = Math.max(group.confidence, confidence);
    group.n++;
    groups.set(text, group);
  }
  if (!groups.size) return original;
  for (const g of groups.values()) {
    if (common && kind(g.text) === common) g.score += common.startsWith('number-') ? 0.95 : (g.n > 1 ? 2.3 : 1.25);
    g.score += g.confidence / 100;
  }
  const ranking = [...groups.values()].sort((a, b) => b.score - a.score);
  const top = ranking[0];
  const valid = parseNumber(original.text);
  // Do not drop identifier zeros or turn a text label into a numeral on a lone guess.
  if ((!valid && (top.n < 2 || /^0\d/.test(original.text) || /[A-Za-z]{2}/.test(original.text)))
    || (valid && original.confidence >= 88 && top.n === 1 && top.text !== candidate(original.text)))
    return { ...original, alternate: top.text === original.text ? undefined : top.text };
  const alt = top.text !== original.text ? original.text : ranking.slice(1)
    .find(g => (g.n >= 2 || g.confidence >= 68) && !near(parseNumber(top.text)!.value, parseNumber(g.text)!.value))?.text;
  return { text: top.text, confidence: top.confidence, alternate: alt };
}
