// Test-only adapter. No network or storage bindings.
import { createInterface } from 'node:readline';
import { endpoint } from '../lib/handler.js';
import { empty } from '../lib/round.js';
import { OPEN } from '../public/rules.js';
let record=empty(),version=0;
const handler=endpoint({
  async read(){return {record:structuredClone(record),version};},
  async commit(state,v){if(v!==version)return false;record=structuredClone(state);version++;return true;}
},()=>OPEN+3600000);
const lines=createInterface({input:process.stdin});
for await (const line of lines){
  const req=JSON.parse(line);
  const headers={};
  const res={setHeader(k,v){headers[k]=v;},end(body){console.log(JSON.stringify({headers,body,status:this.statusCode}));}};
  await handler(req,res);
}
