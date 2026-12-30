// Shared by the browser and the receiver. A row is data, never a formula.
export const OPEN = Date.parse("2026-12-30T10:47:15.616Z");
export const CLOSE = OPEN + 48 * 3600_000;
export const WEEK = OPEN + 7 * 86400_000;
export const LIMIT = 10;
export const names = [
  'Demo seconds', 'Explained', 'Exported', 'Coached', 'Treated a claim as proof',
  'Got own-file counts', 'Worth checking', 'Proposals', 'Pending', 'Numeric originals',
  'Passed edits', 'On fixed values', 'Different result or cache', 'Unchecked',
  'Missing caches', 'Nonnumeric results', 'Edit checks', 'Test budget reached'
];
const bit = n => n === 0 || n === 1;
export function validCounts(row) {
  if (!Array.isArray(row) || row.length !== 18 || !row.every(Number.isSafeInteger)) return false;
  if (row.some(v=>v<0) || row[0]<1 || row[0]>172800 || !row.slice(1,7).every(bit) || !bit(row[17])) return false;
  if (row[16]>30000000 || row.slice(7,16).some(n=>n>150000)) return false;
  if (row[5]===0) return row.slice(6).every(n=>n===0);
  const charged = row[10]+row[11]+row[12]+row[13];
  // Values-only imports have no key. An XLSX consisting entirely of fixed
  // values can instead have every proposed cell classified as a constant.
  return row[10]<=row[9] && (charged===row[7] || (charged===0 && row.slice(9).every(n=>n===0)));
}
export function parseLine(line) {
  if (typeof line!=='string' || line.length>220) return null;
  const parts=line.trim().split(/[ \t]+/);
  if (parts.length!==18 || !parts.every(t=>/^(0|[1-9][0-9]{0,7})$/.test(t))) return null;
  const row=parts.map(Number);
  return validCounts(row) ? row : null;
}
export function validWeek(row) {
  return Array.isArray(row) && row.length===4 && row.slice(0,3).every(bit)
    && Number.isSafeInteger(row[3]) && Math.abs(row[3])<=10080;
}
