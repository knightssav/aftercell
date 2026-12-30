/** Compile the static tour example from the same inferred model as the app. */
import assert from 'node:assert/strict';
import { readFileSync as read, writeFileSync as write, cpSync as copy, mkdirSync } from 'node:fs';
import { address, compare, infer, parseDelimited, probe, simulate, writeWorkbook } from '../dist/index.js';

const base = '.release/';
mkdirSync(base,{recursive:true});
for (const name of ['index.html','main.css','press','evidence','field-test','vercel.json','settlement.png']) copy('site/'+name,base+name,{recursive:true});
const plan = infer(parseDelimited(read('examples/box-office.csv','utf8')));
const [fee] = simulate(plan).pending;
const q = probe(plan,fee);
assert.ok(q && q.outputs.length === 2 && q.outputs[0] === 960 && q.outputs[1] === 800);
const rows = [];
for (let price=25; price<=100; price++) {
  const c = compare(plan,fee,q,{},price);
  const payout = c.outcomes.find(r=>address(r.cell,plan.table.width) === 'G7');
  const charge = c.outcomes.find(r=>r.cell === q.target);
  // Unchanged rows are elided from the comparison.
  const pair = payout?.values ?? [35000,35000];
  assert.ok(charge && !c.undefined && !c.unresolved);
  const row = [...charge.values,...pair,payout?.spread ?? 0];
  const dollars = price-50;
  // Independent closed-form check for all 76 selectable ticket prices.
  assert.deepEqual(row,[price*16,800,35000+144*dollars,35000+160*dollars,16*Math.abs(dollars)]);
  rows.push(row);
}
const code = read('site/price.js','utf8');
assert.ok(code.includes('/*PRICE_ROWS*/ []'));
write(base+'price.js',code.replace('/*PRICE_ROWS*/ []', JSON.stringify(rows)));
for (const [from,to] of [
  ['node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2','manrope.woff2'],
  ['node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2','plex.woff2'],
  ['src/app/mark.svg','mark.svg'],['.web/index.html','app/index.html'],['.web/index.html','Aftercell.html'],
  ['docs/Payouts.png','payouts.png'], ['docs/The-400-Question.pdf','The-400-Question.pdf'],
  ['examples/compare.xlsx','Compare.xlsx'], ['examples/two-contracts.xlsx','Two-Contracts.xlsx'],
  ['examples/box-office.csv','settlement.csv'], ['examples/box-office-next.csv','next-report.csv'],
  ['examples/recovered.xlsx','Box-Office.xlsx'],
  ['bench/results/test.conservative.json','held-out.json'],
  ['bench/results/synthetic.fresh.json','synthetic.json'],
  ['bench/results/answer-sensitivity.json','reversal.json'],
]) copy(from,base+to);
const fonts = ['@fontsource-variable/manrope','@fontsource/ibm-plex-mono'];
write(base+'LICENSES.txt',[read('LICENSE','utf8'),...fonts.map(k=>read('node_modules/'+k+'/LICENSE','utf8'))].join('\n\n'));
write(base+'Per-ticket.xlsx',writeWorkbook(plan,{choices:{[fee.id]:1},edits:{C2:60}}));
console.log('Static site assembled. All 76 prices agree with the independent payout equations.');
