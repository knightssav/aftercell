import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate';
import { infer, parseDelimited, readWorkbook, writeWorkbook } from '../dist/index.js';
import { Model } from '../dist/app/model.js';

const source = name => parseDelimited(readFileSync('examples/' + name + '.csv','utf8'));
const grid = source('box-office');
const plan = infer(grid);
const decisions = {choices:{'col-E-2':0},edits:{C2:60}};
const bytes = writeWorkbook(plan,decisions);
function changeArchive(updates) {
  const parts = unzipSync(bytes);
  for (const [key, fn] of Object.entries(updates)) {
    if (fn == null) delete parts[key];
    else parts[key] = strToU8(fn(parts[key] && strFromU8(parts[key])));
  }
  return zipSync(parts);
}

test('CSV and TSV keep quotes, tabs, trailing fields and embedded newlines', () => {
  assert.deepEqual(parseDelimited('\uFEFFItem,Note,Cost\r\n"One, two","a""b","$2,450.50"\r\n"three\nfour",,\r\n'),
    [['Item','Note','Cost'],['One, two','a"b','$2,450.50'],['three\nfour','','']]);
  assert.deepEqual(parseDelimited('a\tb\tc\n"1,970"\t\t"$40.00"'),[['a','b','c'],['1,970','','$40.00']]);
  assert.deepEqual(parseDelimited('a;b;c\n1;2;3'),[['a','b','c'],['1','2','3']]);
  assert.deepEqual(parseDelimited('x|y|\r1|2|3','|'),[['x','y',''],['1','2','3']]);
  assert.deepEqual(parseDelimited('""'),[['']]);
  for (const bad of ['"', '  ', 'a,"text"junk,b', 'a,'.repeat(257), 'a'.repeat(32768)]) assert.throws(() => parseDelimited(bad));
  assert.throws(() => parseDelimited('data',''));
});

test('XLSX is deterministic, uses native formulas and contains no executable imported text', () => {
  assert.deepEqual(writeWorkbook(plan,decisions),bytes);
  const parts = unzipSync(bytes);
  assert.equal(Object.keys(parts).length,9);
  const live = strFromU8(parts['xl/worksheets/sheet1.xml']);
  assert.match(live,/<f>D2\*0\.1<\/f><v>960<\/v>/);
  assert.match(live,/<f>SUM\(G2:G6\)<\/f><v>36440<\/v>/);
  assert.equal((live.match(/<f>/g) ?? []).length,20);
  for (const n of [2,3]) assert.doesNotMatch(strFromU8(parts['xl/worksheets/sheet'+n+'.xml']),/<f>/);
  const text = ['=1+2','@SUM(A1:B2)','+-literal','<Tag> & "quoted"','_x000A_','00100','\u0007','街🌱','a\rb'];
  const simple = writeWorkbook(infer([text]));
  assert.deepEqual(readWorkbook(simple).grid[0],text);
  assert.equal(readWorkbook(simple).cached,0);
  assert.deepEqual(readWorkbook(simple,1).grid[0],text);
  assert.throws(() => writeWorkbook(infer([[Number.MAX_VALUE]])),/outside/);
});

test('worksheets separate live values, source strings, review and operator assertions', () => {
  const live = readWorkbook(bytes);
  const original = readWorkbook(bytes,1);
  const review = readWorkbook(bytes,2);
  assert.deepEqual(live.sheetNames,['Live','Source','Review','Assertions']);
  assert.equal(live.cached,20);
  assert.equal(live.missing + live.errors,0);
  assert.equal(live.grid[1][2],60);
  assert.equal(live.grid[1][4],960);
  assert.equal(live.grid[6][6],36440);
  assert.equal(original.grid[1][2],'$50.00');
  assert.equal(original.grid[6][6],'$35000.00');
  assert.equal(review.grid.find(r => r[0] === 'E2')[2],'Operator assertion');
  assert.equal(review.grid.find(r => r[0] === 'E2')[7],'=B2*5');
  assert.equal(review.grid.find(r => r[0] === 'C2')[2],'Input edit');
  assert.equal(review.cached + original.cached,0);
  assert.throws(() => readWorkbook(bytes,4),/available worksheet/);
});

test('recovery uses saved results, with unsupported or missing content clearly accounted for', () => {
  const custom = changeArchive({
    'xl/sharedStrings.xml': () => '<sst><si><r><t>A</t></r><r><t>BC</t></r></si></sst>',
    'xl/worksheets/sheet1.xml': () => '<worksheet><sheetData><row r="1">' +
      '<c r="A1" t="s"><v>0</v></c><c r="B1" t="b"><v>1</v></c><c r="C1" t="e"><v>#N/A</v></c>' +
      '<c r="D1"><f>2+5</f><v>11</v></c><c r="E1"><f>7+1</f></c><c r="F1"><v>45</v></c>' +
      '</row></sheetData></worksheet>',
  });
  const x = readWorkbook(custom);
  assert.deepEqual(x.grid,[['ABC','TRUE','#N/A',11,null,45]]);
  assert.equal(x.errors,1);
  assert.equal(x.missing,1);
  assert.equal(x.cached,1);
  assert.equal(readWorkbook(writeWorkbook(infer(x.grid))).cached,0);
});

test('malformed archives, unexpected declarations and invalid cell coordinates are refused', () => {
  for (const b of [new Uint8Array(8),new Uint8Array(12*1024*1024+1),
    changeArchive({'xl/workbook.xml':null}),
    changeArchive({'xl/workbook.xml':()=>'<!DOCTYPE empty><workbook/>'}),
    changeArchive({'xl/worksheets/sheet1.xml':()=>'<worksheet><c r="A8000"><v>3</v></c></worksheet>'}),
    changeArchive({'xl/worksheets/sheet1.xml':()=>'<worksheet><c r="B2"><v>1</v></c><c r="B2"><v>2</v></c></worksheet>'})])
    assert.throws(() => readWorkbook(b));
});

test('an image correction is review text even if it looks like an expression', () => {
  const readings = grid.flat().map(text => ({text}));
  readings[7] = {text:'=1+8',alternate:'Malden'};
  const b = writeWorkbook(plan,decisions,{readings});
  const log = readWorkbook(b,2);
  assert.equal(log.cached,0);
  assert.deepEqual(log.grid.find(r => r[1] === 'Image review').slice(0,5), ['A2','Image review','Reading edited','=1+8','Austin']);
  assert.throws(() => writeWorkbook(plan,decisions,{readings:[]}));
});

test('conditional repairs are formulas in Live, never in Source or Review', () => {
  const p = infer(source('missing-value'));
  const b = writeWorkbook(p,{repair:['D5'],edits:{B5:7}});
  const rebuilt = readWorkbook(b);
  assert.equal(rebuilt.cached,7);
  assert.equal(rebuilt.grid[4][3],294);
  assert.equal(rebuilt.grid[6][3],2038);
  assert.equal(readWorkbook(b,1).grid[4][3],null);
  const log = readWorkbook(b,2);
  assert.equal(log.grid.find(row => row[2]==='Sum restored')[5],'=SUM(D2:D6)');
  assert.equal(log.grid.find(row => row[2]==='Repair approved')[5],'=B5*C5');
  assert.equal(log.cached,0);
});

test('choose, preview, change, undo, redo and reset are one reversible session', () => {
  const m = new Model({name:'Example',grid});
  const fee = m.state.pending[0];
  assert.equal(m.panel.type,'rule');
  m.choose(fee,1);
  assert.equal(m.panel.type,'preview');
  m.edit(m.panel.question.input,m.panel.question.after);
  assert.equal(m.state.values[48],36600);
  m.history(true);
  assert.equal(m.state.values[48],35000);
  m.history(true);
  assert.equal(m.state.pending.length,1);
  m.history(false);
  m.history(false);
  assert.equal(m.state.values[48],36600);
  m.reset();
  assert.equal(m.state.pending.length,1);
  assert.equal(m.state.changed.size,0);
  m.applyBranch(0,75);
  assert.equal(m.state.values[48],38600);
  m.history(true);
  assert.equal(m.state.pending.length,1);
  assert.equal(m.state.values[48],35000);
  m.keepPending();
  assert.equal(m.state.formulas.size,15);
  assert.equal(m.state.pending.length,0);
  assert.throws(()=>m.edit(9,'invalid'));
});

test('acknowledge a mismatch, restore it and undo the repair independently', () => {
  const m = new Model({name:'Invoice',grid:source('one-mismatch')});
  assert.equal(m.panel.type,'exception');
  m.keep(19);
  assert.ok(m.state.kept.has(19));
  m.repair(19,true);
  assert.ok(m.state.linkedTotals.has(27));
  assert.equal(m.state.kept.size,0);
  m.history(true);
  assert.equal(m.state.values[19],225);
  assert.equal(m.state.linkedTotals.size,0);
  assert.ok(m.state.kept.has(19));
});

test('second-table evidence records rule verdicts and counts without copying changed values', () => {
  const notes = {against:source('box-office-next')};
  const checked = writeWorkbook(plan,decisions,notes);
  const review = readWorkbook(checked,2);
  assert.ok(review.grid.some(r => r[1]==='Second version' && r[6].includes('19 of 19')));
  assert.ok(review.grid.some(r => r[0]==='E2' && r[2]==='One rule fits' && r[5]==='=D2*0.1' && r[7]==='0 group discrepancies'));
  const otherChoice = writeWorkbook(plan,{choices:{'col-E-2':1}},notes);
  assert.ok(readWorkbook(otherChoice,2).grid.some(r => r[1]==='Second version' && r[6].includes('11 of 19')));
  assert.doesNotMatch(JSON.stringify(review.grid),/36822|12492|17325/);
  assert.equal(review.cached,0);
  assert.throws(()=>writeWorkbook(plan,decisions,{against:[['a']]}));
});

test('a comparison is a live workbook with shared leaves and closed internal references', async () => {
  const {writeComparison} = await import('../dist/index.js');
  const fee = plan.families.find(f=>f.id==='col-E-2');
  const book = writeComparison(plan,fee);
  assert.deepEqual(book,writeComparison(plan,fee,{},60));
  const opening = writeComparison(plan,fee,{},50);
  const firstView = readWorkbook(opening).grid;
  assert.equal(firstView[2][1],50);
  assert.deepEqual(firstView[4].slice(1),[35000,35000,35000,0]);
  assert.match(firstView[4][0],/Payout/);
  assert.match(firstView[7][0],/Austin.*Venue fee/);
  const [dashboard,inputs,first,second,original,review] = [0,1,2,3,4,5].map(i=>readWorkbook(book,i));
  assert.deepEqual(dashboard.sheetNames,['Compare','Inputs','Rule 1','Rule 2','Source','Review']);
  assert.equal(dashboard.grid[2][1],60);
  assert.deepEqual(dashboard.grid[4].slice(1),[35000,36440,36600,160]);
  assert.equal(inputs.grid[1][2],60);
  assert.equal(inputs.grid[1][4],null);
  assert.equal(first.grid[1][4],960);
  assert.equal(second.grid[1][4],800);
  assert.equal(first.grid[6][6],36440);
  assert.equal(second.grid[6][6],36600);
  assert.equal(original.cached+review.cached,0);
  assert.equal(original.grid[1][2],'$50.00');
  assert.equal(review.grid.find(r=>r[0]==='E2')[2],'Rules compared');
  assert.equal(review.grid.find(r=>r[0]==='E2')[7],'=D2*0.1 or =B2*5');
  const parts=unzipSync(book);
  const xml=i=>strFromU8(parts['xl/worksheets/sheet'+i+'.xml']);
  assert.match(xml(1),/<f>MAX\(C5:D5\)-MIN\(C5:D5\)<\/f>/);
  assert.match(xml(2),/<f>Compare!\$B\$3<\/f>/);
  for (const branch of [3,4]) assert.match(xml(branch),/<f>Inputs!C2<\/f>/);
  assert.match(xml(3),/<f>D2\*0.1<\/f>/);
  assert.match(xml(4),/<f>B2\*5<\/f>/);
  const higher = writeComparison(plan,fee,{},75);
  assert.deepEqual(readWorkbook(higher).grid[4].slice(1),[35000,38600,39000,400]);
  const same = writeComparison(plan,fee,{},50);
  assert.deepEqual(readWorkbook(same).grid[4].slice(1),[35000,35000,35000,0]);
  assert.throws(()=>writeComparison(plan,fee,{},Infinity));
  assert.throws(()=>writeComparison(plan,plan.families.find(f=>f.rules.length===1)));
});

test('reselecting a formula group preserves explicitly accepted exceptions', () => {
  const m = new Model({name:'Invoice',grid:source('one-mismatch')});
  m.keep(19);
  m.choose(m.exceptions.get(19),0);
  assert.ok(m.state.kept.has(19));
  assert.equal(m.state.values[19],225);
});

test('fractional edits retain usable number formats and correct numeric values', () => {
  const p = infer([['Hours','Fee','Rate'],['8','$50','10%']]);
  const edited = writeWorkbook(p,{edits:{A2:8.25,B2:50.25,C2:0.10125}});
  assert.deepEqual(readWorkbook(edited).grid[1],[8.25,50.25,0.10125]);
  const styles = strFromU8(unzipSync(edited)['xl/styles.xml']);
  assert.match(styles,/#,##0\.00/);
  assert.match(styles,/0\.000%/);
  assert.match(styles,/horizontal="right"/);
  assert.doesNotMatch(styles,/formatCode="0"/);
});

test('operator assertions keep the losing rule and the live gap in both directions', () => {
  for (const [index,selected,other,value,alt] of [[0,'=D2*0.1','=B2*5',1200,800],[1,'=B2*5','=D2*0.1',800,1200]]) {
    const workbook = writeWorkbook(plan,{choices:{'col-E-2':index},edits:{C2:75}});
    const assertions = readWorkbook(workbook,3);
    assert.equal(assertions.grid.length,6);
    assert.deepEqual(assertions.grid[1].slice(0,7),['E2','Operator assertion',selected,other,value,alt,value-alt]);
    assert.equal(assertions.cached,15);
    const review = readWorkbook(workbook,2);
    const row = review.grid.find(r => r[0]==='E2');
    assert.equal(row[2],'Operator assertion');
    assert.equal(row[5],selected);
    assert.equal(row[7],other);
    assert.equal(review.cached,0);
    const live = strFromU8(unzipSync(workbook)['xl/worksheets/sheet1.xml']);
    assert.match(live,/promptTitle="Operator assertion"/);
    assert.match(live,/sqref="E2 E3 E4 E5 E6"/);
  }
  const fixed = writeWorkbook(plan,{choices:{'col-E-2':'values'}});
  assert.equal(readWorkbook(fixed).sheetNames.length,3);
  assert.equal(readWorkbook(fixed,2).grid.find(r=>r[0]==='E2')[7],'=D2*0.1 or =B2*5');
});
