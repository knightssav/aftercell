/**
 * Post-hoc diagnostic, separate from the frozen synthetic generator. Recreate
 * its 500 paired observations with the same RNG stream and ask the script to
 * answer as if the OTHER contract applied. No human data is used here.
 */
import { strict as assert } from 'node:assert';
import { readFileSync, writeFileSync } from 'node:fs';
import { address, answer, infer, probe, simulate } from '../dist/core/index.js';

const reference = JSON.parse(readFileSync('bench/results/synthetic.fresh.json'));
let s = reference.seed;
const draw = (lo, hi) => {
  s = (Math.imul(s,1664525) + 1013904223) >>> 0;
  return lo + Math.floor((hi-lo+1)*s / 2**32);
};
const choose = options => options[draw(0,options.length-1)];
const round = n => Number(n.toFixed(2));
const out = {
  study:'Post hoc. Scripted correct and reversed answers only. No human trials.',
  seed:s, tables:0, cases:0, asked:0, correctAnswerPasses:0, reversedAnswerPasses:0,
  fallbackCases:0, fallbackPasses:0, firstRulePasses:0,
};
for (let i=0;i<500;i++) {
  const n = draw(5,11), rate = choose([.05,.08,.10,.12,.15,.20,.25]), price = draw(15,96);
  const items = Array.from({length:n},()=>[draw(11,550),draw(50,350)]);
  const labels = [choose(['City','Item','Region']), choose(['Units','Tickets','Quantity','Seats']),
    choose(['Price','Price each','Unit price']), choose(['Sales','Gross','Line amount']),
    choose(['Fee','Venue fee','Commission','Royalty','Charge']), choose(['Expenses','Cost']), choose(['Net','Payout','Due'])];
  function grid(flat, edits={}) {
    const rows = items.map(([units,cost],i)=>{
      const read=(column,initial)=>edits[column+(i+2)] ?? initial;
      const qty=read('B',units),p=read('C',price),costs=read('F',cost),sales=qty*p;
      const fee=flat ? qty*(price*rate) : sales*rate;
      return ['Record '+(i+1),qty,p,sales,round(fee),costs,round(sales-fee-costs)];
    });
    const total = col=>round(rows.reduce((a,r)=>a+r[col],0));
    return [labels,...rows,['Total',total(1),null,...[3,4,5,6].map(total)]];
  }
  assert.deepEqual(grid(false),grid(true));
  const plan = infer(grid(false)), state = simulate(plan);
  const family = plan.families.find(f=>f.matches.includes(11));
  const q = family && probe(plan,family,{},state);
  const edits = {C2:price+draw(25,80),B3:items[1][0]+draw(12,39),C3:price+draw(9,21)};
  const first = Object.fromEntries(state.pending.map(f=>[f.id,0]));
  const last = (n+2)*7-1;
  const targets = [11,13,18,20,last-2,last];
  out.tables++;
  for (const flat of [false,true]) {
    out.cases++;
    const truth = grid(flat,edits).flat();
    const pass = choices=>{
      const values=simulate(plan,{choices,edits}).values;
      return Number(targets.every(k=>values[k]!=null && Math.abs(values[k]-truth[k])<=1e-6));
    };
    const initial = pass(first);
    out.firstRulePasses+=initial;
    if(!q) {
      out.fallbackCases++;
      out.fallbackPasses+=initial;
      continue;
    }
    out.asked++;
    const pick = policy=>answer(q,grid(policy,{[address(q.input,7)]:q.after}).flat()[q.target]);
    const yes = pick(flat), no = pick(!flat);
    assert.ok(yes!=null && no!=null && yes!==no);
    out.correctAnswerPasses+=pass({...first,[family.id]:yes});
    out.reversedAnswerPasses+=pass({...first,[family.id]:no});
  }
}
assert.equal(out.asked,reference.twins.uniqueAnswerMatched);
assert.equal(out.correctAnswerPasses,reference.twins.questionAndEditPassed);
assert.equal(out.firstRulePasses,reference.twins.firstRulePassed);
assert.equal(out.correctAnswerPasses+out.fallbackPasses,reference.twins.answerThenEditPassed);
assert.equal(out.reversedAnswerPasses,0);
const json = JSON.stringify(out,null,2)+'\n';
if(process.argv[2]) writeFileSync(process.argv[2],json);
process.stdout.write(json);
