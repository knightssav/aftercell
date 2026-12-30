import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { address, analyze, answer, checkSnapshot, columnLabel, compare, crossCheck, display, excel, formulaAt,
  gridFromTable, indexOfCell, infer, instantiate, makeTable, near, parseDelimited, parseNumber,
  probe, roundTo, selected, simulate, writeWorkbook } from '../dist/index.js';
import { replayGate } from '../dist/core/replay.js';

const fixture = name => parseDelimited(readFileSync('examples/' + name + '.csv', 'utf8'));
const demo = name => infer(fixture(name));
const plan = text => infer(parseDelimited(text.trim()));
const at = (p, addr) => indexOfCell(addr, p.table.width, p.table.height);
const value = (p, s, addr) => s.values[at(p, addr)];
const actual = (p, s, addr) => excel(s.formulas.get(at(p, addr)), p.table.width);
const box = demo('box-office');
const fee = box.families.find(f => f.id === 'col-E-2');

test('A1 references round trip at both limits, including case and anchors', () => {
  assert.equal(columnLabel(0), 'A');
  assert.equal(columnLabel(25), 'Z');
  assert.equal(columnLabel(26), 'AA');
  assert.equal(columnLabel(255), 'IV');
  assert.equal(indexOfCell('$aa$4', 30, 4), 116);
  assert.equal(indexOfCell(' iv5000 ', 256), 1279999);
  for (let w = 1; w <= 256; w += 3)
    for (const id of [0, w - 1, w, w * 4999, w * 5000 - 1]) assert.equal(indexOfCell(address(id, w), w), id);
  for (const s of ['A0', 'A01', 'D1', 'A4', 'A', '$2', '1A', '=A1', 'A1+1', 'Z!A1', 'A$$2'])
    assert.throws(() => indexOfCell(s, 3, 3));
  assert.throws(() => columnLabel(-1));
});

test('accounting, sign, separators, decimal percentages and scientific notation', () => {
  for (const [raw, expected] of [[' ($1,204.00) ', -1204], ['−€45.20', -45.2], ['£-6', -6],
    ['1 300', 1300], ['9\u202f171.4', 9171.4], ['+.32', 0.32], ['8.25%', .0825],
    ['3e-4', .0003], ['(50%)', -.50], ['0.00', 0], ['12.', 12], [123, 123]])
    assert.equal(parseNumber(raw)?.value, expected);
  for (const raw of ['00201', '01.0', '1234567890123456', '0x10', '1,50', '1.200,25', '1,23,345', '9/10',
    '($−9)', '$12%', 'A4', '=SUM(A1)', '', null, 'NaN', 'Inf', '3E400', '2021-05-03'])
    assert.equal(parseNumber(raw), null);
  assert.equal(display(.125, parseNumber('7.00%').format), '12.50%');
  assert.equal(display(-1234.5, parseNumber('$1,000.00').format), '−$1,234.50');
  assert.throws(() => parseNumber(Infinity));
});

test('observations are copied, frozen and padded without modifying labels', () => {
  const g = [['item', 'value'], ['x', '$56'], ['y']];
  const p = makeTable(g);
  g[1][1] = 'altered';
  assert.equal(p.raw[3], '$56');
  assert.equal(p.values[3], 56);
  assert.throws(() => { p.raw[3] = 0; });
  assert.throws(() => { p.formats[3].style = 'number'; });
  assert.deepEqual(gridFromTable(p), [['item','value'],['x','$56'],['y',null]]);
  for (const bad of [[], [[]], [[{}]], [[false]], [[NaN]], [[Infinity]], [['x'.repeat(32768)]],
    [Array(257).fill(1)], Array(5001).fill([1]), Array(2000).fill(Array(100).fill(0))])
    assert.throws(() => makeTable(bad));
});

test('rounding supports negative halves and does not confuse nearby balances', () => {
  assert.equal(roundTo(-1.005, 2), -1.01);
  assert.equal(roundTo(2.675, 2), 2.68);
  assert.equal(roundTo(-4.5, 0), -5);
  assert.ok(near(0.1 + 0.2, 0.3));
  assert.ok(!near(1e11, 1e11 + .01));
  assert.ok(!near(NaN, 0));
});

test('the box office has a genuine ambiguity with a unique discriminating edit', () => {
  const state = simulate(box);
  assert.equal(state.formulas.size, 15);
  assert.deepEqual(state.pending, [fee]);
  assert.equal(selected(fee, {}), undefined);
  assert.equal(formulaAt(box, fee, 0), '=D2*0.1');
  assert.equal(formulaAt(box, fee, 1), '=B2*5');
  assert.equal(probe(box, box.families[0]), null);
  const q = probe(box, fee);
  assert.deepEqual(q, { input: at(box,'C2'), before:50, after:60, target:at(box,'E2'),
    outputs: [960,800], separated:1 });
  assert.equal(answer(q,960), 0);
  assert.equal(answer(q,800), 1);
  assert.equal(answer(q,777), undefined);
  assert.equal(answer({ ...q, outputs:[800,800,900] },800), undefined);
  assert.equal(state.changed.size, 0);
  assert.equal(box.table.raw[q.input], '$50.00');
});

test('forking uses the full dependency graph and does not commit either branch', () => {
  const q = probe(box, fee);
  const c = compare(box, fee, q);
  assert.equal(c.outcomes.length, 6);
  assert.deepEqual(c.highlight, { cell: at(box,'G7'), before:35000, values:[36440,36600], spread:160, total:true });
  assert.equal(c.undefined + c.unresolved, 0);
  assert.equal(compare(box,fee,q,{},50).highlight, undefined);
  assert.equal(compare(box,fee,q,{},75).highlight.spread, 400);
  assert.deepEqual(compare(box,fee,q,{edits:{ F2:2000 }}).highlight.values, [36240,36400]);
  assert.equal(simulate(box).edits.size, 0);
  assert.throws(() => compare(box,fee,q,{},NaN));
  assert.throws(() => compare(box,fee,{...q,target:0}));
});

test('unanswered choices block downstream cells and export even when the initial data match', () => {
  const s = simulate(box, { edits:{ C2:60 } });
  assert.equal(value(box,s,'D2'), 9600);
  assert.deepEqual([...s.blocked].map(n => address(n, 7)), ['E2','G2','E7','G7']);
  assert.equal(value(box,s,'G7'), null);
  assert.throws(() => writeWorkbook(box), /review/i);
  assert.throws(() => writeWorkbook(box, { edits:{ C2:60 } }), /review/i);
  const same = simulate(box, { edits:{ F2:1850 } });
  assert.equal(same.blocked.size, 0);
  assert.equal(value(box,same,'G7'), 34950);
});

test('three deliberate policies keep distinct future behavior', () => {
  for (const [pick, total] of [[0,36440],[1,36600],['values',36600]]) {
    const s = simulate(box, {choices:{[fee.id]:pick}, edits:{C2:60}});
    assert.equal(value(box,s,'G7'),total);
    assert.equal(s.formulas.size,pick === 'values' ? 15 : 20);
    assert.equal(s.pending.length + s.errors.size,0);
  }
  const kept = simulate(box,{choices:{[fee.id]:'values'},edits:{B2:180}});
  const per = simulate(box,{choices:{[fee.id]:1},edits:{B2:180}});
  assert.equal(value(box,kept,'E2'), 800);
  assert.equal(value(box,per,'E2'), 900);
  assert.equal(actual(box,per,'G7'),'=SUM(G2:G6)');
});

test('unknown, invalid or contradictory user decisions fail closed', () => {
  for (const d of [{choices:{bad:0}}, {choices:{[fee.id]:2}}, {choices:{[fee.id]:-1}},
    {choices:{[fee.id]:0.5}}, {edits:{ D2:1 }}, {edits:{ E2:1 }}, {edits:{ A1:1 }},
    {edits:{ B2:Infinity }}, {edits:{ A88:1 }}, {repair:['G3']}, {keep:['C4']}])
    assert.throws(() => simulate(box,d));
  assert.throws(() => instantiate({ op:'multiply',a:1,b:2 },2,'column',4));
  assert.throws(() => instantiate({ op:'change',a:1 },2,'column',4));
});

test('different directions, discounts, previous balances and relative changes', () => {
  const order = demo('order-book');
  const os = simulate(order,{ edits:{B2:20} });
  assert.equal(actual(order,os,'F2'),'=D2*(1-E2)');
  assert.ok(near(value(order,os,'F7'),1502.10));
  const profit = demo('quarters');
  const ps = simulate(profit,{edits:{B2:20000}});
  assert.equal(value(profit,ps,'B6'),12990);
  assert.equal(actual(profit,ps,'B6'),'=B4-B5');
  const balance = demo('balance');
  const bs = simulate(balance,{edits:{B4:870}});
  assert.equal(actual(balance,bs,'D3'),'=D2+B3-C3');
  assert.equal(value(balance,bs,'D7'),2811);
  assert.equal(bs.formulas.has(at(balance,'D2')),false);
  const delta = plan('Month,Price,Change\njan,50,\nfeb,70,20\nmar,97,27\napr,85,-12\nmay,121,36');
  const ds = simulate(delta,{edits:{B3:30}});
  assert.equal(value(delta,ds,'C3'),-20);
  assert.equal(value(delta,ds,'C4'),67);
});

test('absolute rate and decimal margin round-trip to the expected Excel expressions', () => {
  const tax = plan('VAT,8.25%\nItem,Net,VAT\nA,100,8.25\nB,80,6.60\nC,240,19.80\nD,20,1.65');
  const ts = simulate(tax,{edits:{B1:.05}});
  assert.equal(actual(tax,ts,'C6'),'=B6*$B$1');
  assert.equal(value(tax,ts,'C6'),1);
  const margin = plan('Year,Cost,Revenue,Margin\n2020,61,99,38.38%\n2021,52,91,42.86%\n2022,78,93,16.13%\n2023,84,121,30.58%');
  const state = simulate(margin,{edits:{ B2:33 }});
  assert.equal(actual(margin,state,'D2'),'=ROUND((C2-B2)/C2,4)');
  assert.equal(value(margin,state,'D2'), .6667);
});

test('undefined divisions propagate through totals and stop Excel export', () => {
  const p = plan('Item,Revenue,Units,Each\na,400,5,80\nb,360,6,60\nc,126,7,18\nd,312,8,39\nTotal,,,197');
  const d = {edits:{ C2:0 }};
  const state = simulate(p,d);
  assert.ok(state.errors.has(at(p,'D2')));
  assert.ok(state.errors.has(at(p,'D6')));
  assert.throws(() => writeWorkbook(p,d), /undefined/i);
});

test('a guessed constant needs explicit review', () => {
  const p = plan('Sales,Commission\n100,10\n450,45\n80,8\n670,67');
  assert.equal(p.families[0].review,'constant');
  assert.equal(simulate(p).formulas.size,0);
  assert.equal(simulate(p).pending.length,1);
  assert.equal(probe(p,p.families[0]), null);
});

test('skips calendar progressions, identifiers, duplicate evidence and sparse noise', () => {
  for (const text of ['A,B,Year\n1000,1000,2000\n1000,1001,2001\n1000,1002,2002\n1000,1003,2003',
    'Qty,Price,Out\n1,20,20\n1,20,20\n1,20,20\n1,20,20',
    'ID,Amount\n001,3\n002,6\n003,9', 'a,b,c\n2,3,6\n4,5,20', 'a,b,c\n1,0,0\n6,0,0\n2,0,0'])
    assert.equal(simulate(plan(text)).formulas.size,0);
});

test('two independent arithmetic checks work for a typo and a missing output, including transpose', () => {
  for (const name of ['one-mismatch','missing-value']) for (const transpose of [true,false]) {
    const g = fixture(name);
    const p = infer(transpose ? g[0].map((_,i) => g.map(row => row[i])) : g);
    const [bad,total,hours] = transpose ? ['E4','G4','E2'] : ['D5','D7','B5'];
    const f = p.families.find(f => f.reconciliation);
    assert.equal(f.reconciliation.exception,at(p,bad));
    assert.equal(f.reconciliation.total,at(p,total));
    assert.equal(f.reconciliation.predicted,252);
    assert.equal(f.reconciliation.residual,252);
    const before = simulate(p);
    assert.equal(before.formulas.has(at(p,bad)),false);
    assert.equal(before.formulas.has(at(p,total)),false);
    const repair = simulate(p,{repair:[bad]});
    assert.equal(repair.formulas.size,7);
    assert.equal(value(p,repair,bad),252);
    assert.equal(value(p,repair,total),1996);
    assert.equal(repair.changed.size,1);
    const changed = simulate(p,{repair:[bad],edits:{[hours]:7}});
    assert.equal(value(p,changed,bad),294);
    assert.equal(value(p,changed,total),2038);
    assert.equal(p.table.raw[at(p,bad)], name === 'missing-value' ? '' : '$225.00');
    assert.equal(simulate(p,{keep:[bad]}).kept.size,1);
    assert.throws(() => simulate(p,{keep:[bad],repair:[bad]}));
    assert.throws(() => simulate(p,{repair:[bad],edits:{[total]:1}}));
  }
});

test('no fabricated corroboration when a total or line disagrees', () => {
  for (const name of ['one-mismatch','missing-value']) {
    const g = fixture(name);
    g[6][3] = 2000;
    const p = infer(g);
    assert.equal(p.families.some(f => f.reconciliation),false);
    assert.equal(simulate(p).changed.size,0);
    if (name === 'missing-value') assert.throws(() => simulate(p,{repair:['D5']}));
  }
});

test('anchors in repeated price cards restore sparse weekly schedules in both orientations', () => {
  const g = fixture('price-cards');
  for (const transposed of [false,true]) {
    const p = infer(transposed ? g[0].map((_,i) => g.map(row => row[i])) : g);
    const s = simulate(p, {edits:transposed ? {B4:3} : {D2:3}});
    assert.equal(s.formulas.size,40);
    assert.equal(value(p,s,transposed ? 'C4' : 'D3'),24);
    assert.equal(value(p,s,'D4'),15);
    assert.equal(value(p,s,transposed ? 'F4' : 'D6'),25);
    assert.equal(s.errors.size,0);
  }
});

test('only another OCR reading can be supported, and one correction must be unique', () => {
  const g = fixture('one-mismatch');
  assert.deepEqual(crossCheck(g,{D5:'$252.00'}), [
    {cell:'D5',alternate:'$252.00',target:'D5',formula:'=B5*C5',support:4,axis:'column'}]);
  assert.deepEqual(crossCheck(g,{D5:'252',C5:'37.5'}),[]);
  assert.deepEqual(crossCheck(g,{D5:'215'}),[]);
  assert.deepEqual(crossCheck(g,{}),[]);
  assert.equal(g[4][3],'$225.00');
});

test('the replay guard withholds a formula that would amplify an otherwise tiny drift', () => {
  const table = makeTable([[1, 1, 1e8, 1e8]]);
  const groups = [
    {axis:'column',matches:[1],total:true,rules:[{op:'scale',a:0,factor:1.000000000005}]},
    {axis:'column',matches:[3],total:true,rules:[{op:'multiply',a:1,b:2}]},
  ];
  assert.equal(replayGate(table,groups,false),1);
  assert.deepEqual(groups[1].matches,[]);
});

test('the example suite is acyclic and every displayed alternative replays its observed examples', () => {
  for (const file of ['balance','box-office','one-mismatch','order-book','quarters','price-cards','missing-value']) {
    const p = demo(file);
    assert.deepEqual(analyze(p.table),p);
    assert.equal(new Set(p.families.map(f => f.id)).size,p.families.length);
    for (const f of p.families) for (const [i] of f.rules.entries()) {
      const state = simulate(p, {choices:{[f.id]:i}});
      assert.equal(state.changed.size,0);
      assert.equal(state.errors.size,0);
      for (const [id,calc] of state.formulas) assert.ok(calc.refs.every(k => k >= 0 && k < id));
    }
  }
});

test('a second snapshot discriminates between policies and separates local from global replay', () => {
  const next = fixture('box-office-next');
  const candidate = checkSnapshot(box,next);
  const result = candidate.groups.find(f=>f.id===fee.id);
  assert.equal(result.status,'supported');
  assert.deepEqual(result.failures,[0,3]);
  assert.deepEqual(result.surviving,[0]);
  assert.equal(result.suggestion,0);
  assert.deepEqual(result.witness,{cell:11,original:800,observed:960,predictions:[960,800]});
  assert.equal(candidate.replay.blocked,12);
  const a = checkSnapshot(box,next,{choices:{[fee.id]:0},edits:{C2:123}});
  assert.deepEqual(a.replay,{inputs:6,tested:19,passed:19,blocked:0,mismatches:[]});
  const b = checkSnapshot(box,next,{choices:{[fee.id]:1}});
  assert.equal(b.replay.passed,11);
  assert.equal(b.replay.mismatches.length,8);
  assert.deepEqual(b.groups,a.groups);
  assert.equal(simulate(box).pending.length,1);
});

test('matching the same snapshot never endorses a rule and layout mismatches fail visibly', () => {
  const grid = fixture('box-office');
  const copy = checkSnapshot(box,grid);
  assert.equal(copy.changedCells,0);
  assert.equal(copy.replay.tested,0);
  assert.ok(copy.groups.every(g=>g.status==='untested' && g.suggestion==null));
  assert.throws(()=>checkSnapshot(box,grid.slice(1)),/same/);
  grid[3][2] = '';
  assert.throws(()=>checkSnapshot(box,grid),/C4/);
  const changed = fixture('box-office-next');
  changed[1][0] = 'Other';
  assert.throws(()=>checkSnapshot(box,changed),/A2/);
});

test('observed disagreement, fixed history, and nondiscriminating changes are different results', () => {
  const original = fixture('box-office');
  original[1][2] = '$60';
  original[1][3] = '$9,600';
  const result = checkSnapshot(box,original);
  const f = result.groups.find(r=>r.id===fee.id);
  assert.deepEqual(f.surviving,[1]);
  assert.equal(f.status,'multiple');
  assert.equal(f.suggestion,undefined);
  original[1][4] = 123;
  assert.equal(checkSnapshot(box,original).groups.find(r=>r.id===fee.id).status,'conflict');
  const frozen = fixture('box-office');
  frozen[1][2] = 60;
  assert.equal(checkSnapshot(box,frozen).groups.find(g=>g.id==='col-D-2').status,'fixed');
});

test('the transpose of an order table includes the same totals and line formulas', () => {
  const g = fixture('order-book');
  const p = infer(g[0].map((_,i)=>g.map(row=>row[i])));
  const s = simulate(p,{edits:{B2:20}});
  assert.equal(s.formulas.size,13);
  assert.equal(s.pending.length,0);
  assert.ok(near(value(p,s,'G6'),1502.1));
});

test('leading zero line items stay inside a contiguous sum', () => {
  const p = infer([['Item','Qty'],['a',0],['b',0],['c',7],['d',6],['Total',13]]);
  const s = simulate(p,{edits:{B2:2}});
  assert.equal(actual(p,s,'B6'),'=SUM(B2:B5)');
  assert.equal(value(p,s,'B6'),15);
});
