/** Designed stress cases. The answer oracle here is perfect and synthetic.
 * Every pair of fee policies has exactly the same visible starting numbers. */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { address, answer, checkSnapshot, infer, near, probe, simulate } from '../dist/core/index.js';

const seed = Number(process.argv[2] ?? 40807);
if (!Number.isSafeInteger(seed)) throw new Error('Use an integer seed.');
let rng = seed >>> 0;
function random() {
  rng = (Math.imul(1664525, rng) + 1013904223) >>> 0;
  return rng / 0x100000000;
}
const int = (lo, hi) => lo + Math.floor(random() * (hi - lo + 1));
const pick = items => items[int(0, items.length - 1)];
const sum = a => a.reduce((x,y)=>x+y,0);
const close = (a,b) => a != null && Math.abs(a-b) <= 0.000001;
const transpose = rows => rows[0].map((_,i) => rows.map(r=>r[i]));
const start = p => {
  const s = simulate(p);
  assert.equal(s.errors.size + s.changed.size,0);
  for (const [id,calc] of s.formulas) assert.ok(calc.refs.every(k=>k<id));
  return s;
};

const twins = {tables:0, worlds:0, questionFound:0, uniqueAnswerMatched:0, firstRulePassed:0,
  answerThenEditPassed:0, questionAndEditPassed:0, firstRuleBoth:0, answeredBoth:0, snapshotSuggested:0, snapshotThenEditPassed:0};
const misses = [];
for (let caseId = 0; caseId < 500; caseId++) {
  const n = int(5,11);
  const rate = pick([.05,.08,.10,.12,.15,.20,.25]);
  const price = int(15,96);
  const items = Array.from({length:n}, (_,i)=>({name:'Record '+(i+1), count:int(11,550), cost:int(50,350)}));
  const header = [pick(['City','Item','Region']),pick(['Units','Tickets','Quantity','Seats']),
    pick(['Price','Price each','Unit price']),pick(['Sales','Gross','Line amount']),
    pick(['Fee','Venue fee','Commission','Royalty','Charge']),pick(['Expenses','Cost']),pick(['Net','Payout','Due'])];
  const make = (mode, overrides = new Map()) => {
    const rows = items.map(({name,count,cost}, i) => {
      const v = (j,x) => overrides.get((i+1) * 7 + j) ?? x;
      const qty = v(1,count), p = v(2,price), sale = qty * p;
      const fee = mode === 0 ? sale * rate : qty * (price * rate);
      const costs = v(5,cost);
      return [name,qty,p,sale,Number(fee.toFixed(2)),costs,Number((sale - fee - costs).toFixed(2))];
    });
    const total = j => Number(sum(rows.map(row=>row[j])).toFixed(2));
    return [header,...rows,['Total',total(1),null,total(3),total(4),total(5),total(6)]];
  };
  const grid = make(0);
  assert.deepEqual(grid,make(1));
  const p = infer(grid), state = start(p);
  const family = p.families.find(f=>f.matches.includes(11));
  const q = family ? probe(p,family,{},state) : null;
  const change = new Map([[9,price+int(25,80)],[15,items[1].count + int(12,39)],[16,price+int(9,21)]]);
  assert.ok(!q || change.get(q.input) !== q.after || change.size > 1);
  const edits = Object.fromEntries([...change].map(([id,n])=>[address(id,7),n]));
  const defaults = Object.fromEntries(state.pending.map(f=>[f.id,0]));
  const baseline = simulate(p,{choices:defaults,edits});
  const last = (n+2)*7-1;
  const targets = [11,13,18,20,last-2,last];
  let firstPassed = 0, futurePassed = 0;
  twins.tables++;
  if (q) twins.questionFound++;
  for (const mode of [0,1]) {
    twins.worlds++;
    const expected = make(mode,change).flat();
    const oracle = q ? make(mode,new Map([[q.input,q.after]])).flat()[q.target] : undefined;
    const selected = q ? answer(q,oracle) : undefined;
    if (selected != null) twins.uniqueAnswerMatched++;
    const second = make(mode, new Map([[9,price+7],[15,items[1].count+5]]));
    const report = checkSnapshot(p,second);
    const byWitness = { ...defaults };
    for (const group of report.groups) if (group.suggestion != null) {
      if (group.id === family?.id) twins.snapshotSuggested++;
      byWitness[group.id] = group.suggestion;
    }
    const observed = simulate(p,{choices:byWitness,edits});
    twins.snapshotThenEditPassed += Number(targets.every(k=>close(observed.values[k],expected[k])));
    const scenario = selected == null ? baseline : simulate(p,{choices:{...defaults,[family.id]:selected},edits});
    if (targets.every(k=>close(baseline.values[k],expected[k]))) firstPassed++;
    if (targets.every(k=>close(scenario.values[k],expected[k]))) {
      futurePassed++;
      if (selected != null) twins.questionAndEditPassed++;
    } else if (misses.length < 10) misses.push({caseId,mode,rate,price,asked:!!q,answer:selected ?? null});
  }
  twins.firstRulePassed += firstPassed;
  twins.answerThenEditPassed += futurePassed;
  twins.firstRuleBoth += Number(firstPassed===2);
  twins.answeredBoth += Number(futurePassed===2);
}
assert.equal(twins.firstRuleBoth,0);

const arithmetic = {tables:0, editedCells:0, correctCells:0, allCorrect:0};
for (let i=0;i<400;i++) {
  const n = int(5,14), rotate = i%2 === 1;
  const items = Array.from({length:n},()=>[int(2,90),int(4,280),int(1,30)]);
  const make = () => {
    const body = items.map(([units,price,discount],idx) => ['Run '+idx,units,price,units*price,
      discount+'%',Number((units*price*(1-discount/100)).toFixed(2))]);
    const totals = j=>Number(sum(body.map(row=>row[j])).toFixed(2));
    const base = [['Item','Units','Price','Subtotal','Discount','Due'],...body,['Total',totals(1),null,totals(3),null,totals(5)]];
    return rotate ? transpose(base) : base;
  };
  const p=infer(make()), first=start(p);
  const cell=(r,c)=>rotate ? c*p.table.width+r : r*p.table.width+c;
  const changes = {};
  const targets = [cell(n+1,3),cell(n+1,5)];
  for (const j of [0,n-1]) {
    items[j][0] += 13; items[j][1] += 5;
    changes[address(cell(j+1,1),p.table.width)] = items[j][0];
    changes[address(cell(j+1,2),p.table.width)] = items[j][1];
    targets.push(cell(j+1,3),cell(j+1,5));
  }
  // No oracle for the uncomplicated cases. Leave open groups at their values.
  const s = simulate(p, {edits:changes, choices:Object.fromEntries(first.pending.map(f=>[f.id,'values']))});
  const expected = make().flat();
  const hits = targets.filter(k=>close(s.values[k],expected[k]));
  arithmetic.tables++;
  arithmetic.editedCells += targets.length;
  arithmetic.correctCells += hits.length;
  arithmetic.allCorrect += Number(hits.length === targets.length);
}

const repairs = {tables:0,offered:0,correct:0,silentlyAltered:0,falseSupport:0};
for (let i=0;i<300;i++) {
  const rows = Array.from({length:int(6,11)},(_,k)=>{
    const count=int(1,20),price=int(10,900);
    return ['Run '+k,count,price,count*price];
  });
  const total = sum(rows.map(r=>r[3]));
  const missing = int(1,rows.length-2), original=rows[missing][3];
  rows[missing][3] = i%2 ? null : original+int(1,200);
  const g=[['Task','Hours','Rate','Amount'],...rows,['Total',null,null,total]];
  const p=infer(g), state=start(p);
  const bad = (missing+1)*4+3, last=g.length*4-1;
  repairs.tables++;
  if (state.formulas.has(bad)) repairs.silentlyAltered++;
  if (p.families.some(f=>f.reconciliation?.exception === bad)) {
    repairs.offered++;
    const fixed = simulate(p, {repair:[address(bad,4)]});
    repairs.correct += Number(near(fixed.values[bad],original) && near(fixed.values[last],total) && fixed.formulas.has(last));
  }
  g.at(-1)[3] += 0.27;
  const negative = infer(g);
  repairs.falseSupport += Number(negative.families.some(f=>f.reconciliation?.exception === bad));
}
assert.equal(repairs.silentlyAltered,0);
assert.equal(repairs.falseSupport,0);

const controls = {independent:0, anyActivation:0, proportional:0, proportionalAuto:0, correlatedFixed:0, correlatedAuto:0, rejectedAfterSnapshot:0};
for(let i=0;i<300;i++) {
  const make = body=> [['Item','X','Y','Observed'],...body];
  const independent = Array.from({length:8},(_,j)=>['Entry '+j,int(1,200),int(1,200),int(1,200)]);
  controls.independent++;
  controls.anyActivation += Number(start(infer(make(independent))).formulas.size>0);
  const proportional = independent.map(([name,x,y])=>[name,x,y,x*3]);
  controls.proportional++;
  controls.proportionalAuto += Number(start(infer(make(proportional))).formulas.size>0);
  // A deliberately hard negative. Observed is a historical snapshot, stipulated
  // to stay fixed even though its numbers are consistent with a perfect product.
  const historical = independent.map(([name,x,y])=>[name,x,y,x*y]);
  controls.correlatedFixed++;
  const history = infer(make(historical));
  controls.correlatedAuto += Number(start(history).formulas.size>0);
  historical[0][1] += 1;
  const next = checkSnapshot(history,make(historical));
  controls.rejectedAfterSnapshot += Number(next.groups.some(r=>r.status==='fixed'));
}
const results = {seed,twins,arithmetic,repairs,controls,firstTenMisses:misses};
const output = JSON.stringify(results,null,2)+'\n';
process.stdout.write(output);
if (process.argv[3]) writeFileSync(process.argv[3],output);
