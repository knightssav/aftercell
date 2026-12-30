import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readWorkbook } from '../dist/index.js';

const sample = 'examples/box-office.csv';
const run = (args, input) => spawnSync(process.execPath, ['dist/cli.js', ...args], { input, encoding:'utf8' });
const json = (args, input) => {
  const result = run([...args,'--json'],input);
  assert.equal(result.status,0,result.stderr);
  return JSON.parse(result.stdout);
};
test('CLI output contains a real question, rule numbers, previews and a recovered total', () => {
  const summary = json(['inspect',sample]);
  assert.equal(summary.pending,1);
  const f = summary.families.find(x=>x.question);
  assert.deepEqual(f.question,{input:'C2',from:50,to:60,target:'E2',results:[960,800],separatedPairs:1});
  const projection = json(['compare',sample,'--group',f.id,'--value','75']);
  assert.equal(projection.highlight,'G7');
  assert.equal(projection.results.at(-1).spread,400);
  const result = json(['inspect',sample,'--answer',f.id+'=800','--set','C2=60']);
  assert.equal(result.changed.find(x=>x.cell==='G7').value,36600);
  assert.equal(result.decisions.choices[f.id],2);
});

test('CLI accepts piped data and refuses unknown choices or ambiguous outcomes', async () => {
  const summary = json(['inspect','-'],await readFile(sample));
  assert.equal(summary.formulas,15);
  for (const rest of [['--answer','col-E-2=999'],['--choose','col-E-2=0'],['--sheet','2'],
    ['--choose','unknown=1'],['--set','C2=7','--set','$C$2=8'],['--set','D2=9']])
    assert.equal(run(['inspect',sample,...rest]).status,1);
});

test('CLI protects source files and existing output, and produces consistent JSON receipts', async t => {
  const dir = await mkdtemp(join(tmpdir(),'aftercell-test-'));
  t.after(() => rm(dir,{ force:true, recursive:true }));
  const out = join(dir,'output.xlsx');
  const build = ['build',sample,'--out',out];
  assert.equal(run(build).status,1);
  await writeFile(out,'before');
  assert.equal(run([...build,'--keep-others']).status,1);
  assert.equal(await readFile(out,'utf8'),'before');
  const result = json([...build,'--choose','col-E-2=1','--set','C2=60','--force']);
  assert.equal(result.formulas,20);
  assert.equal(readWorkbook(await readFile(out)).grid[6][6],36440);
  assert.equal(run(['build',out,'--out',out,'--force']).status,1);
  assert.equal(json(['inspect',out,'--sheet','2']).pending,1);
});

test('CLI verifies against a second snapshot, without training on the new rows', () => {
  const data = json(['verify',sample,'--against','examples/box-office-next.csv','--choose','col-E-2=1']);
  assert.equal(data.replay.passed,19);
  assert.equal(data.groups.find(g => g.id==='col-E-2').suggestion,1);
  assert.equal(data.groups.find(g => g.id==='col-E-2').witness.cell,'E2');
  assert.equal(run(['verify',sample,'--against','examples/quarters.csv']).status,1);
});

test('CLI can export alternative models to a separate sheet per rule', async t => {
  const dir = await mkdtemp(join(tmpdir(),'aftercell-compare-'));
  t.after(() => rm(dir,{ force:true, recursive:true }));
  const out = join(dir,'both.xlsx');
  const cmd = ['compare',sample,'--out',out,'--value','75'];
  const result = json(cmd);
  assert.equal(result.output,out);
  assert.deepEqual(readWorkbook(await readFile(out)).grid[4].slice(1),[35000,38600,39000,400]);
  assert.equal(run(cmd).status,1);
  assert.equal(run(['compare',sample,'--force']).status,1);
  assert.equal(run(['compare',sample,'--out',out+'.csv']).status,1);
});

test('CLI grade receipts are aggregate only unless detailed fields are requested', () => {
  const file='examples/two-contracts.xlsx';
  const receipt = run(['score',file,'--counts-only']);
  assert.equal(receipt.status,0);
  const data = JSON.parse(receipt.stdout);
  assert.deepEqual(Object.keys(data),['schema','mode','counts']);
  assert.equal(data.counts.passed,15);
  assert.doesNotMatch(receipt.stdout,/Austin|\.xlsx|B2|E2|D2|=|\$|Contract/);
  const detailed = json(['score',file,'--sheet','2','--choose','col-E-2=1']);
  assert.equal(detailed.counts.edit_miss,5);
  assert.equal(detailed.mode,'assisted');
  assert.ok(detailed.cells.some(c => c.witness && c.original==='=5*B2'));
  for (const args of [['score',sample],['inspect',sample,'--counts-only'],['score',file,'--counts-only','--json'],['score',file,'--set','B2=10']])
    assert.equal(run(args).status,1);
});
