import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import Tess from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js';
import { initEngine } from '../dist/ocr/recognize.js';
import { parseNumber, address, infer, simulate, crossCheck } from '../dist/core/index.js';

const core = await Tess({ printErr() {}, TesseractProgress() {} });
const language = gunzipSync(readFileSync('node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'));
const ocr = initEngine(core, language);
const dir = process.argv[2] || 'bench/data/images/';
const cases = [];
const retry = !process.argv.includes('--first');
for (const file of readdirSync(dir).filter(x => x.endsWith('.json')).sort()) {
  const { width, height, grid, font, size, dpr } = JSON.parse(readFileSync(dir + '/' + file));
  let result;
  try {
    result = ocr.scan({ width, height, pixels: readFileSync(dir + '/' + file.replace('.json', '.gray')) }, undefined, retry);
  } catch (error) {
    console.error(file, error.message);
    const numeric = grid.flat().filter(x => parseNumber(x)).length;
    cases.push({ file, font, size, dpr, exactShape:false, flags:0, suggestions:[], cells:grid.flat().length,
      numeric, missed:numeric, failure:error.message, errors:[] });
    continue;
  }
  const flags = result.readings.flat().filter(cell => cell.small || cell.alternate != null || cell.confidence < 72).length;
  const got = result.readings.map(row => row.map(cell => cell.text));
  const alternate = Object.fromEntries(result.readings.flat().flatMap((cell,i) => cell.alternate
    ? [[address(i, got[0].length), cell.alternate]] : []));
  const suggestions = crossCheck(got, alternate);
  const exactShape = grid.length === got.length && grid[0].length === got[0].length;
  const errors = [];
  let numeric = 0, missed = 0, missedUnflagged = 0, suggestedRight = 0, suggestedWrong = 0;
  for (let r = 0; r < grid.length; r++) for (let c = 0; c < grid[r].length; c++) {
    const original = grid[r][c], actual = got[r]?.[c] ?? '';
    const n = parseNumber(original)?.value;
    if (n != null) {
      numeric++;
      if (n !== parseNumber(actual)?.value) {
        missed++;
        const item = result.readings[r]?.[c];
        if (!item || !(item.small || item.alternate != null || item.confidence < 72)) missedUnflagged++;
      }
    }
    const hint = suggestions.find(s => s.cell === address(r * grid[0].length + c, grid[0].length));
    if (hint) {
      if (n != null && n !== parseNumber(actual)?.value && parseNumber(hint.alternate)?.value === n) suggestedRight++;
      else suggestedWrong++;
    }
    if (original !== actual) errors.push([address(r * grid[0].length + c, grid[0].length), original, actual, result.readings[r]?.[c]?.confidence, result.readings[r]?.[c]?.alternate]);
  }
  const counts = (g) => {
    const s = simulate(infer(g));
    return [s.formulas.size, s.pending.length];
  };
  cases.push({ file, font, size, dpr, exactShape, flags, suggestions, cells: grid.flat().length, numeric, missed, missedUnflagged, suggestedRight, suggestedWrong, errors, found: counts(got), reference: counts(grid) });
  console.log(file, exactShape ? 'shape OK' : 'WRONG SHAPE', missed, '/', numeric, 'numeric errors', errors.slice(0, 10));
}
ocr.dispose();
mkdirSync('bench/runs', { recursive: true });
writeFileSync(process.argv[3] || 'bench/runs/ocr.json', JSON.stringify(cases, null, 2) + '\n');
