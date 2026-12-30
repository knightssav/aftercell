import { appendFileSync, createReadStream, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { address, checkSnapshot, formulaAt, infer, simulate } from '../dist/core/index.js';

const keys = ['original','compatible','supported','new'];
const path = key=>'bench/runs/pairs.'+key+'.jsonl';
for (const k of keys) writeFileSync(path(k),'');
const totals = { sheets:0, usable:0, withCandidates:0, missingSecond:0, misaligned:0,
  compatible:0, numericChanges:0, compatibleWithCandidates:0, changedWithCandidates:0,
  supportedGroups:0, newlySupportedGroups:0, thirdsAligned:0, thirdInformativeGroups:0, thirdAllMatch:0 };
function checked(p,grid) {
  if (!grid?.length) return null;
  try { return checkSnapshot(p,grid); }
  catch(e) {
    if (/label or cell type|same .* rows/.test(e.message)) return null;
    throw e;
  }
}
for await (const line of createInterface({input:createReadStream('bench/data/pairs.values.jsonl')})) {
  const {id,grid,second,third} = JSON.parse(line);
  const records = Object.fromEntries(keys.map(k=>[k,{id,formulas:{},pending:0,exceptions:0}]));
  totals.sheets++;
  if (grid.length) {
    totals.usable++;
    const plan = infer(grid), state = simulate(plan);
    if (state.changed.size || state.errors.size) throw new Error('Replay failed on ' + id);
    const candidates = plan.families.length>0;
    totals.withCandidates += Number(candidates);
    const b = checked(plan,second);
    const c = b && checked(plan,third);
    if (!second.length) totals.missingSecond++;
    else if (!b) totals.misaligned++;
    if (b) {
      totals.compatible++;
      totals.numericChanges += Number(b.changedCells>0);
      totals.compatibleWithCandidates += Number(candidates);
      totals.changedWithCandidates += Number(candidates && b.changedCells>0);
      totals.thirdsAligned += Number(!!c);
    }
    for (const [i,family] of plan.families.entries()) {
      const active = state.formulas.has(family.matches[0]);
      const suggestion = b?.groups[i].suggestion;
      const thirdCheck = c?.groups[i];
      if (suggestion != null) {
        if (active) totals.supportedGroups++;
        else totals.newlySupportedGroups++;
        if (thirdCheck && thirdCheck.checked>0) {
          totals.thirdInformativeGroups++;
          if (thirdCheck.failures[suggestion]===0) totals.thirdAllMatch++;
        }
      }
      for (const cell of family.matches) {
        const a=address(cell,plan.table.width);
        if (active) {
          records.original.formulas[a]=formulaAt(plan,family,0,cell);
          if (b) records.compatible.formulas[a]=records.original.formulas[a];
        } else records.original.pending++;
        if (suggestion!=null)
          records[active?'supported':'new'].formulas[a]=formulaAt(plan,family,suggestion,cell);
      }
    }
    records.original.exceptions = plan.families.reduce((n,f)=>n+f.exceptions.length,0);
  }
  for (const key of keys) appendFileSync(path(key),JSON.stringify(records[key])+'\n');
}
writeFileSync('bench/runs/pairs.alignment.json',JSON.stringify(totals,null,2)+'\n');
console.log(totals);
