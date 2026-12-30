import { LIMITS, dimensionError } from '../core/table.js';

function detectSeparator(s: string): string {
  const counts = [0, 0, 0];
  const delimiters = ['\t', ',', ';'];
  let quoted = false, lines = 0;
  for (const ch of s.slice(0, 16_384)) {
    if (ch === '"') quoted = !quoted;
    if (quoted) continue;
    if (ch === '\n' && ++lines > 8) break;
    const i = delimiters.indexOf(ch);
    if (i >= 0) counts[i]++;
  }
  if (counts[0]) return '\t';
  const first = s.split(/[\r\n]/, 1)[0];
  if (counts[2] && (!first.includes(',') || counts[2] > counts[1])) return ';';
  return ',';
}

/** RFC 4180-style quotes, embedded newlines, CRLF, TSV, semicolon exports and BOM. */
export function parseDelimited(text: string, delimiter?: string): string[][] {
  if (text.length > LIMITS.bytes) throw new Error('Paste a table under 12 MB.');
  const s = text.replace(/^\uFEFF/, '');
  if (!s.trim()) throw new Error('Paste a table or choose a file.');
  const split = delimiter ?? detectSeparator(s);
  if (split.length !== 1 || split === '"' || /[\r\n]/.test(split)) throw new Error('Invalid delimiter.');
  const out: string[][] = [];
  let row: string[] = [], part = '', quoted = false, closed = false, cells = 0;
  const flushCell = () => {
    if (++cells > LIMITS.cells || row.length >= LIMITS.columns) throw new Error(dimensionError);
    row.push(part);
    part = '';
    closed = false;
  };
  const flushRow = () => {
    flushCell();
    if (out.length >= LIMITS.rows) throw new Error(dimensionError);
    out.push(row);
    row = [];
  };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch !== '"') part += ch;
      else if (s[i + 1] === '"') { part += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (ch === split) flushCell();
    else if (ch === '\n' || ch === '\r') {
      flushRow();
      if (ch === '\r' && s[i + 1] === '\n') i++;
    } else if (closed) {
      if (ch !== ' ') throw new Error('Unexpected text after a closing quote.');
    } else if (ch === '"' && part === '') quoted = true;
    else part += ch;
    if (part.length > LIMITS.text) throw new Error('A cell exceeds 32,767 characters.');
  }
  if (quoted) throw new Error('A quoted cell is missing its closing quote.');
  if (part !== '' || row.length || closed) flushRow();
  return out;
}
