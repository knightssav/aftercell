/** The engine only reads values. Answer keys are used by score.py in a separate process. */
import { createReadStream, createWriteStream, mkdirSync } from 'node:fs';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { address, analyze, excel, makeTable, simulate } from '../dist/core/index.js';

const [split = 'dev', policy = 'conservative'] = process.argv.slice(2);
if (!['dev', 'test'].includes(split) || !['conservative', 'permissive'].includes(policy)) {
  throw new Error('Usage: node bench/run.mjs [dev|test] [conservative|permissive]');
}
mkdirSync('bench/runs', { recursive: true });
const output = createWriteStream('bench/runs/' + split + '.' + policy + '.jsonl');
let total = 0, elapsed = 0, active = 0;
for await (const line of createInterface({ input: createReadStream('bench/data/' + split + '.values.jsonl') })) {
  const { id, grid } = JSON.parse(line);
  const results = { id, formulas: {}, pending: 0, exceptions: 0 };
  if (grid.length) {
    const start = performance.now();
    const table = makeTable(grid);
    const plan = analyze(table, { policy });
    const state = simulate(plan);
    if (state.errors.size || state.changed.size) throw new Error('Replay failed on sheet ' + id + ' ' + [...state.changed].slice(0, 4));
    for (const [cell, calc] of state.formulas) {
      results.formulas[address(cell, table.width)] = excel(calc, table.width);
    }
    results.pending = state.pending.reduce((n, f) => n + f.matches.length, 0);
    results.exceptions = plan.families.reduce((n, f) => n + f.exceptions.length, 0);
    const ms = performance.now() - start;
    if (ms > 1500) console.log('Sheet', id, table.width, '×', table.height, Math.round(ms) + ' ms');
    elapsed += ms;
    active += state.formulas.size;
  }
  if (!output.write(JSON.stringify(results) + '\n')) await once(output, 'drain');
  total++;
}
output.end();
await once(output, 'close');
console.log(split, policy, total, 'sheets,', active, 'activated,', Math.round(elapsed), 'ms');
