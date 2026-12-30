import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { infer, readWorkbook, scoreWorkbook } from '../dist/index.js';
import { translateShared } from '../dist/io/read.js';

const bytes = readFileSync('examples/two-contracts.xlsx');
const percentage = {choices:{'col-E-2':0}};
const flat = {choices:{'col-E-2':1}};
function withSheet(replace) {
  const data = unzipSync(bytes);
  const sheet = 'xl/worksheets/sheet1.xml';
  data[sheet] = strToU8(replace(strFromU8(data[sheet])));
  return zipSync(data);
}

test('the intact fixture hides two competing programs and a fixed historical report', () => {
  const sets = [0,1,2].map(i => readWorkbook(bytes,i));
  assert.deepEqual(sets[0].grid,sets[1].grid);
  assert.deepEqual(sets[1].grid,sets[2].grid);
  assert.deepEqual(sets.map(x=>x.cached),[20,20,0]);
  assert.deepEqual(infer(sets[0].grid).families,infer(sets[2].grid).families);
  for (const i of [0,1]) {
    const blind = scoreWorkbook(bytes,i);
    assert.equal(blind.counts.attempts,15);
    assert.equal(blind.counts.passed,15);
    assert.equal(blind.counts.pending,5);
    assert.equal(blind.counts.original,20);
    for (const [j,choice] of [percentage,flat].entries()) {
      const report = scoreWorkbook(bytes,i,choice);
      assert.equal(report.counts.passed,i===j ? 20 : 15);
      assert.equal(report.counts.edit_miss,i===j ? 0 : 5);
      assert.equal(report.counts.checks,i===j ? 95 : 85);
      assert.equal(report.counts.pending,0);
      assert.equal(report.counts.on_constant,0);
      assert.deepEqual(report,scoreWorkbook(bytes,i,{...choice,edits:{C2:100}}));
    }
  }
  const fixed = scoreWorkbook(bytes,2);
  assert.equal(fixed.counts.on_constant,15);
  assert.equal(fixed.counts.original,0);
  assert.equal(fixed.counts.passed,0);
});

test('a wrong answer matches the static report and fails specific local edits', () => {
  const report = scoreWorkbook(bytes,1,percentage);
  const r = report.cells.find(x=>x.cell==='E2');
  assert.equal(r.original,'=5*B2');
  assert.equal(r.proposed,'=D2*0.1');
  assert.equal(r.verdict,'edit_miss');
  assert.deepEqual(r.witness.edits,[{cell:'B2',before:160,after:187.68}]);
  assert.ok(Math.abs(r.witness.original - 938.4) < 1e-8);
  assert.equal(r.witness.proposed,800);
});

test('unsupported, stale, out-of-sheet and self-referential source formulas are never successes', () => {
  const cases = [
    ['B2*C2+1','cache_mismatch'], ['Other!B2*C2','unverified'], ['D2','unverified'],
    ['XFD1*B2','unverified'], ['SUM(B2:C2)','cache_mismatch'], ['C2*B2^200','unverified'],
    ['IF(B2=160,8000,5)','unverified'], ['B2*C2/0','unverified'], ['+A2','unverified'],
    ['('.repeat(90)+'B2*C2'+')'.repeat(90),'unverified'], ['A'.repeat(4200),'unverified'],
    ['PRODUCT(B2:C2)','passed'], ['+(B2*C2)','passed'], ['ABS(B2*C2)','passed'],
    ['B2*C2*1.00E+0','passed'], ['B2*C2*(100%)','passed'], ['AVERAGE(C2,C2)*B2','passed'],
    ['ROUND(B2*C2,0)','edit_miss'], ['MIN(C2,C2)*MAX(B2,B2)','passed'],
  ];
  for (const [expression,want] of cases) {
    const modified = withSheet(xml=>xml.replace('C2*B2',expression));
    const report = scoreWorkbook(modified);
    const result = report.cells.find(c=>c.cell==='D2');
    assert.equal(result.verdict,want,expression);
    assert.equal(report.counts.original,20);
    assert.equal(report.counts.attempts,15);
    assert.equal(report.counts.passed,want==='passed' ? 15 : 14);
  }
});

test('mixed relative references respect the two independent anchors in shared formulas', () => {
  const base = {origin:'D5',region:'D5:J20',formula:'A2+$B2+C$3+$A$1+1E5+SUM(B2:C3)'};
  assert.equal(translateShared(base,'E7'),'B4+$B4+D$3+$A$1+1E5+SUM(C4:D5)');
  assert.equal(translateShared(base,'J21'),'');
  assert.equal(translateShared({...base,region:'D5'},'D5'),base.formula);
  assert.equal(translateShared({...base,region:'D5'},'D6'),'');
  assert.equal(translateShared({...base,formula:'Other!B2'},'E7'),'');
  assert.equal(translateShared({...base,formula:'"A1"'},'E7'),'');
  assert.equal(translateShared({...base,formula:'AA100'},'E7'),'AB102');
  const shared = withSheet(xml=>xml.replace(/<f>C([2-6])\*B\1<\/f>/g, (_,r)=>r==='2'
    ? '<f t="shared" si="0" ref="D2:D6">C2*B2</f>' : '<f t="shared" si="0"/>'));
  const result = scoreWorkbook(shared);
  assert.equal(result.counts.passed,15);
  assert.equal(result.cells.find(c=>c.cell==='D5').original,'=C5*B5');
  const orphan = withSheet(xml=>xml.replace('<f>C3*B3</f>','<f t="shared" si="0"/>'));
  assert.equal(scoreWorkbook(orphan).counts.unverified,1);
});
