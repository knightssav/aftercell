'use strict';
// No requests, telemetry, free-text fields or storage. Accept only one of the
// first-pass schemas, calculate an allowlisted row, and copy on explicit click.
const byId = id => document.getElementById(id);
const choice = name => document.querySelector('input[name="'+name+'"]:checked')?.value;
const labels = ['Demo seconds','Explained','Exported','Coached','Mistook a claim for proof',
  'Own file produced counts','Worth checking','Proposals','Undecided cells','Original numeric formulas',
  'Passed edits','On stored values','Different result or cache','Unchecked proposals',
  'Missing caches','Nonnumeric results','Edit checks','Budget reached'];
let start, timer, elapsed, metrics;
let readVersion = 0;
const ready = byId('ready');
const begin = byId('begin');
ready.checked = false;
ready.addEventListener('change',()=>{begin.disabled=!ready.checked;});
function reveal(id) {
  const s=byId(id);
  s.hidden=false;
  s.querySelector('h2').focus({preventScroll:true});
  s.scrollIntoView({block:'start'});
}
begin.addEventListener('click',()=>{
  if (!ready.checked) return;
  byId('before').hidden=true;
  reveal('demo');
});
const seconds = () => Math.min(172800,Math.max(1,Math.ceil((Date.now()-start)/1000)));
byId('start').addEventListener('click',()=>{
  if (start) return;
  start=Date.now();
  byId('start').textContent='Reopen demo';
  byId('stop').disabled=false;
  byId('timed').textContent='Timing the demo…';
  byId('timed').removeAttribute('role');
  timer = setInterval(()=>{byId('timed').textContent=seconds()+' seconds elapsed';},1000);
});
byId('stop').addEventListener('click',()=>{
  if (!start || elapsed) return;
  elapsed=seconds();
  clearInterval(timer);
  byId('start').hidden=true;
  byId('stop').disabled=true;
  byId('timed').textContent='Demo stopped at '+elapsed+' seconds.';
  reveal('real');
});
function exact(obj,keys){
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || Object.keys(obj).length!==keys.length ||
     !keys.every(k=>Object.hasOwn(obj,k))) throw Error();
}
function parseCounts(text) {
  const r=JSON.parse(text);
  exact(r,['schema','mode','counts']);
  if (r.mode!=='automatic') throw Error();
  const c = r.counts;
  function validate(keys) {
    exact(c,keys);
    for(const k of keys) {
      if (k==='budgetExceeded' ? typeof c[k]!=='boolean' :
        !Number.isSafeInteger(c[k]) || c[k]<0 || c[k]>(k==='checks' ? 30000000:150000)) throw Error();
    }
  }
  if (r.schema==='aftercell/observations/1') {
    validate(['attempts','pending','questions','exceptions','withheld']);
    return [c.attempts,c.pending,0,0,0,0,0,0,0,0,0];
  }
  if (r.schema!=='aftercell/score/1') throw Error();
  validate(['original','attempts','passed','pending','checks','on_constant','edit_miss','unverified',
        'cache_mismatch','uninformative','missing','nonnumeric','budgetExceeded']);
  const failed=c.edit_miss+c.cache_mismatch;
  const unknown=c.unverified+c.uninformative;
  if (c.passed>c.original || c.passed+c.on_constant+failed+unknown!==c.attempts) throw Error();
  return [c.attempts,c.pending,c.original,c.passed,c.on_constant,failed,unknown,
    c.missing,c.nonnumeric,c.checks,Number(c.budgetExceeded)];
}
function reset() {
  byId('report').hidden=true;
  byId('code').value='';
  byId('copied').textContent='';
  byId('warning').textContent='';
}
byId('outcome').addEventListener('change',()=>{
  readVersion++;
  const opened=choice('opened')==='1';
  byId('receipt').hidden=!opened;
  byId('json').value='';
  byId('check').textContent='';
  byId('finish').hidden=opened;
  byId('usefulness').hidden=!opened;
  metrics=opened?undefined:Array(11).fill(0);
  reset();
});
byId('json').addEventListener('change',async()=>{
  const seq=++readVersion;
  const file=byId('json').files?.[0];
  metrics=undefined;
  reset();
  byId('finish').hidden=true;
  const check=byId('check');
  check.className='';
  check.textContent='';
  if(!file) return;
  try {
    if(file.size>4096 || !/\.json$/i.test(file.name)) throw Error();
    const data=parseCounts(await file.text());
    if (seq!==readVersion) return;
    metrics=data;
    check.textContent='Read locally. '+data[0]+' proposed, '+data[1]+' undecided. '+
      (data[2] ? data[3]+' passed of '+data[2]+' original numeric formulas.' : 'No numeric formula key. Accuracy is unknown.');
    byId('finish').hidden=false;
  } catch {
    if(seq!==readVersion) return;
    check.className='problem';
    check.textContent='Use the original automatic report from Source → First-pass counts. Assisted results and other files are excluded.';
  }
});
byId('finish').addEventListener('change',reset);
byId('make').addEventListener('click',()=>{
  reset();
  const flags=['explained','exported','coached','mistaken','opened','useful'].map(n=>
    n==='useful' && choice('opened')==='0' ? 0:Number(choice(n)));
  if (!metrics || !elapsed || flags.some(x=>x!==0 && x!==1)) {
    byId('warning').textContent='Please complete each item before preparing your counts.';
    return;
  }
  const row=[elapsed,...flags,...metrics];
  if (row.length!==labels.length || !row.every(n=>Number.isSafeInteger(n)&&n>=0)) return;
  byId('code').value=row.join('\t');
  const dl=byId('legend');
  dl.replaceChildren();
  labels.forEach((name,i)=>{
    const pair=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');
    dt.textContent=name;
    dd.textContent=String(row[i]);
    pair.append(dt,dd);
    dl.append(pair);
  });
  byId('report').hidden=false;
  byId('report').scrollIntoView({block:'center'});
});
byId('copy').addEventListener('click',async()=>{
  const text=byId('code').value;
  if (!/^\d+(\t\d+){17}$/.test(text)) return;
  try{
    await navigator.clipboard.writeText(text);
    byId('copied').textContent='Copied 18 numbers.';
  }catch{
    byId('code').focus();
    byId('code').select();
    byId('copied').textContent='Copy the selected numbers.';
  }
});
