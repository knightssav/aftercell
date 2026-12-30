import assert from 'node:assert/strict';
import { OPEN,CLOSE,WEEK,parseLine,validCounts } from '../public/rules.js';
import { empty,processRequest,summary,validRequest,validRound } from '../lib/round.js';
import { endpoint } from '../lib/handler.js';

const own=[66,1,1,0,0,1,1,15,5,20,15,0,0,0,0,0,80,0];
const csv=[115,1,1,0,0,1,0,15,5,0,0,0,0,0,0,0,0,0];
const blocked=[204,0,0,0,0,0,...Array(12).fill(0)];
const zero=[27,1,1,0,0,1,0,...Array(11).fill(0)];
const mistake=[53,1,1,0,1,1,1,...Array(11).fill(0)];
for (const row of [own,csv,blocked,zero,mistake]) {
  assert(validCounts(row));
  assert.deepEqual(parseLine(row.join('\t')),row);
  assert.deepEqual(parseLine(row.join('  ')),row);
}
for (const bad of ['text',own.join(','),own.join('\t')+'\tsensitive',own.join('\n'),own.join('\t')+'\t1','0'.repeat(221),null,{},'']) assert.equal(parseLine(bad),null);
for (const [pos,v] of [[0,0],[0,172801],[1,4],[2,'1'],[3,0.5],[5,0],[6,-1],[7,150001],[9,4],[10,16],[11,1],[15,-1],[16,30000001],[17,2]]) {
  const row=own.slice();row[pos]=v;assert(!validCounts(row));
}
function mock() {
  let state=empty(), version=0;
  return {read: async()=>({version,record:structuredClone(state)}),
    commit: async(r,v)=>{
      if (v!==version) return false;
      assert.ok(validRound(r));version++;state=structuredClone(r);return true;
    }};
}
const db=mock();
const code=n=>Number(n).toString(16).padStart(48,'0');
const join=n=>({code:code(n),agree:true,action:'join'});
const send=(n,row=own)=>({...join(n),action:'return',row});
const week=n=>({...join(n),action:'week',row:[1,1,0,-2]});
const run=(body,t=OPEN+1)=>processRequest(body,db,()=>t);
const message=async(x,word)=>assert.equal((await x).message,word);
for (const bad of [{...join(1),name:'fake'},{...send(1),data:'x'},{...send(1),agree:false},
    {...send(1),action:'receipt'},{...join(3),code:'x'},null,{},[],{...week(1),row:[1,1,1,1,'x']}]) {
  assert(!validRequest(bad));await message(run(bad),'invalid');
}
await message(run(join(1),OPEN-1),'closed');
await message(run(send(1)),'unknown');
await message(run(join(1),CLOSE+1),'closed');
assert.equal((await db.read()).version,0);
assert.equal(summary([],OPEN+20).phase,'open');
const results=await Promise.all(Array.from({length:18},(_,i)=>run(join(i+1))));
assert.equal(results.filter(r=>r.message==='joined').length,10);
assert.equal(results.filter(r=>r.message==='full').length,8);
assert.equal(summary((await db.read()).record.slots,OPEN+9).phase,'full');
await message(run(week(1)),'missing');
await message(run(join(1)),'joined');
await message(run(join(21)),'full');
await message(run(send(1),CLOSE+1),'closed');
const saved=await Promise.all([run(send(1)),run(send(1,blocked))]);
assert.deepEqual(saved.map(x=>x.message),['saved','already']);
await message(run(send(1)),'saved');
await message(run(send(2,blocked)),'saved');
await message(run(send(3,csv)),'saved');
await message(run(send(4,mistake)),'saved');
await message(run(send(5,zero),CLOSE),'saved');
await message(run(week(1),WEEK),'saved');
await message(run(week(2),WEEK+1),'closed');
const resume=n=>({...join(n),action:'resume'});
await message(run(resume(1),WEEK),'followed');
await message(run(resume(2),WEEK),'saved');
await message(run(resume(8),CLOSE),'joined');
await message(run(resume(8),WEEK),'closed');
await message(run(resume(11)),'unknown');
const report=await db.read();
assert(!JSON.stringify(report).includes(code(1)));
assert.equal(report.record.slots[0].row[0],66);
assert.deepEqual(summary(report.record.slots,CLOSE+10),{phase:'closed',reserved:10,received:5});
assert.equal(report.version,16);
const db2=mock();
await Promise.all(Array.from({length:15},()=>processRequest(join(1),db2,()=>OPEN)));
assert.equal((await db2.read()).record.slots.length,1);
assert.equal((await db2.read()).version,1);
const host='aftercell-field.vercel.app';
async function call(body=join(1),change={},method='POST',url='/api/field',database=db2) {
  const res={headers:{},setHeader(k,v){this.headers[k]=v},end(buffer){this.value=JSON.parse(buffer)}};
  const req={body,method,url,headers:{origin:'https://'+host,host,'sec-fetch-site':'same-origin',
    'content-type':'application/json','content-length':String(JSON.stringify(body).length),...change}};
  await endpoint(database,()=>OPEN+5000)(req,res);
  assert.equal(res.headers['Cache-Control'],'private, no-store');
  assert(!JSON.stringify(res).includes(code(1)));
  return res;
}
assert.equal((await call(send(1))).statusCode,200);
assert.equal((await call(send(1),{'content-length':undefined})).statusCode,200);
assert.equal((await call({text:'x'.repeat(500)},{'content-length':undefined})).statusCode,413);
assert.equal((await call(join(1),{origin:'https://else.invalid'})).statusCode,403);
assert.equal((await call(join(1),{host:'else.invalid'})).statusCode,403);
assert.equal((await call(join(1),{'sec-fetch-site':'cross-site'})).statusCode,403);
assert.equal((await call(join(1),{'content-length':385})).statusCode,413);
assert.equal((await call(join(1),{'content-type':'multipart/form-data'})).statusCode,415);
assert.equal((await call(join(1),{},'POST','/api/field?text=ignore')).statusCode,400);
assert.equal((await call(join(1),{},'DELETE')).statusCode,405);
assert.equal((await call('nonsense')).statusCode,400);
assert.deepEqual((await call({}, {},'GET')).value,{phase:'open',reserved:1,received:1});
assert.deepEqual((await call({}, {},'GET','/api/field',{read:()=>{throw Error('private')}})).value,{message:'retry'});
console.log('OK fixed window, 18 and 4 fields, no arbitrary data, blocked and zero files, concurrent enrollment and retries, first write retained, no public rows, same-origin requests, explicit consent and storage errors.');
