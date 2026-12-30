/** Feed only a stripped observation to the public engine. */
import { createReadStream, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { infer, simulate, writeWorkbook } from '../dist/index.js';

const [path,id,output] = process.argv.slice(2);
if (!path?.endsWith('.values.jsonl') || !id || !output) throw new Error('Use a prepared values file, sheet id and output.');
let found = false;
for await (const line of createInterface({input:createReadStream(path)})) {
  const record = JSON.parse(line);
  if (record.id !== Number(id)) continue;
  const plan = infer(record.grid);
  const state = simulate(plan);
  if (state.pending.length || state.changed.size || state.errors.size) throw new Error('Requires review.');
  writeFileSync(output,writeWorkbook(plan),{flag:'wx'});
  console.log('Rebuilt',state.formulas.size,'formulas from values only.');
  found = true;
  break;
}
if (!found) throw new Error('Sheet not found.');
