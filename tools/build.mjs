import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
const read = path => readFileSync(path, 'utf8');
const b64 = path => readFileSync(path).toString('base64');
const dep = 'node_modules/';
const core = dep + 'tesseract.js-core/tesseract-core-simd-lstm';
async function bundle(path) {
  const result = await build({ entryPoints: [path], write: false, target: 'es2022', bundle: true,
    format: 'iife', platform: 'browser', legalComments: 'inline', minify: true, charset: 'utf8' });
  return result.outputFiles[0].text;
}
const descriptions = {
  'box-office': ['Tour settlement', 'Exact values from a five-city tour'],
  'order-book': ['Order book', 'Quantities, prices, discounts and totals'],
  'one-mismatch': ['Studio invoice', 'Spot an exception without overwriting it'],
  'price-cards': ['Print shop', 'Sparse sales and profits across four services'],
  'missing-value': ['Missing line item', 'Restore a blank using two arithmetic checks'],
  'quarters': ['Quarterly profit', 'A model that calculates across columns'],
  'balance': ['Cash balance', 'Carry a running balance from month to month'],
};
const samples = Object.fromEntries(Object.entries(descriptions).map(([key, [title, detail]]) =>
  [key, { title, detail, data: read('examples/' + key + '.csv') }]));
const font = dep + '@fontsource-variable/';
const css = read('src/app/style.css')
  .replace('%%MANROPE%%', b64(font + 'manrope/files/manrope-latin-wght-normal.woff2'))
  .replace('%%NEWS%%', b64(font + 'newsreader/files/newsreader-latin-wght-italic.woff2'))
  .replace('%%MONO%%', b64(dep + '@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2'));
const mark = read('src/app/mark.svg');
const licensed = ['fflate','@xmldom/xmldom','tesseract.js-core','@fontsource-variable/manrope',
  '@fontsource-variable/newsreader','@fontsource/ibm-plex-mono'];
let notices = read('LICENSE') + '\n' + read('NOTICE.md') + '\n' + read('docs/OCR-NOTICES.txt');
for (const name of licensed) notices += '\n\n' + name + '\n' + read(dep + name + '/LICENSE');
const built = {
  ICON: encodeURIComponent(mark), MARK: mark, STYLE: css,
  APP: await bundle('src/app/main.ts'), SAMPLES: JSON.stringify(samples).replaceAll('<', '\\u003c'),
  READER: Buffer.from(read(core + '.js') + '\n' + await bundle('src/ocr/worker.ts')).toString('base64'),
  WASM: gzipSync(readFileSync(core + '.wasm'), { level: 9 }).toString('base64'),
  LANGUAGE: b64(dep + '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'),
  SECOND: read('examples/box-office-next.csv'),
  SETTLEMENT_BOOK:b64('examples/compare.xlsx'),
  TEST_BOOK:b64('examples/two-contracts.xlsx'),
  SAMPLE_IMAGE: b64('examples/box-office.png'), SMALL_IMAGE:b64('examples/small-print.png'), NOTICES: notices,
};
const html = read('src/app/index.html').replace(/%%([A-Z_]+)%%/g, (_, k) => {
  if (!built[k]) throw new Error('Missing asset ' + k);
  return built[k].replace(/<\/script/gi, '<\\/script');
});
mkdirSync('.web', { recursive: true });
writeFileSync('.web/index.html', html);
console.log('Aftercell · offline HTML · ' + (Buffer.byteLength(html) / 1e6).toFixed(2) + ' MB');
