import { names, parseLine, validWeek, WEEK, CLOSE } from './rules.js';
const publicUrl='https://aftercell-field.vercel.app/';
const invitation='Do you settle shows or check recurring quotes and reports? We’re looking for ten people to try Aftercell. Pick one messy file before opening the test. Your file stays on your device. First round closes Jan 1 at 10:47 UTC.';
const $=id=>document.getElementById(id);
const slotKey='aftercell-field-01';
const good=token=>typeof token==='string' && /^[0-9a-f]{48}$/.test(token);
const fromLink=/^#place=([0-9a-f]{48})$/.exec(location.hash)?.[1];
if (location.hash || location.search) history.replaceState(null,'','/');
let code=fromLink, busy=false, phase='', current='intro';
let controller;
try { if (!code) code=sessionStorage.getItem(slotKey); } catch { /* Memory-only is fine. */ }
if (!good(code)) code=null;
function show(id,focus=true) {
  current=id;
  for(const s of ['intro','active','done','resume']) $(s).hidden=id!==s;
  $('continuation').hidden=id==='intro';
  $('private').hidden=id==='resume' || id==='intro';
  if (focus) $(id).querySelector('h1')?.focus();
}
function notice(text){
  $('notice').textContent=text;
  $('notice').hidden=!text;
  if (text) $('notice').focus();
}
const problems={
  full:'The first ten places have been reserved. You can still try the local test without enrolling.',
  closed:'This response window has closed. Thank you for your interest.',
  invalid:'Check the numbers against the original row and try again.',
  retry:'We could not confirm a response. Keep this tab open and retry the same action. You cannot overwrite an earlier return.',
  already:'Your first submission is already recorded. It stays unchanged.',
  unknown:'This place could not be found. Check the private link you saved.',
  missing:'Please return your first attempt before a follow-up.'
};
function state(){
  $('join').disabled=busy || phase!=='open' || !$('ready').checked || !$('consent').checked;
  $('send').disabled=busy || !$('agree').checked || !parseLine($('line').value);
  $('continue').disabled=busy;
  $('week-send').disabled=busy || !$('week-consent').checked || !validWeek(weekValues());
  $('line').readOnly=busy;
}
function closeEntry(message){
  $('join-controls').hidden=true;
  $('places').textContent=phase==='full'?'Full':'Closed';
  $('no-seats').hidden=false;
  $('no-seats').textContent=message;
  $('invite').hidden=true;
}
async function capacity() {
  try {
    const res=await fetch('/api/field',{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(14000)});
    if(!res.ok) throw Error();
    const info=await res.json();
    phase=info.phase;
    if(phase==='open') {
      const available=10-info.reserved;
      $('places').textContent=available+(available===1?' place open':' places open');
    } else closeEntry(problems[phase] || 'The first round is not open.');
  } catch {
    $('places').textContent='Unavailable';
    notice('We couldn’t confirm availability. Reload to check again, or try the local test without enrolling.');
  }
  state();
}
function issueCode() {
  return [...crypto.getRandomValues(new Uint8Array(24))].map(b=>b.toString(16).padStart(2,'0')).join('');
}
function remember(){
  try{sessionStorage.setItem(slotKey,code);} catch { /* Use the private link if needed. */ }
}
async function action(type,row){
  if (busy) return;
  if (type==='join') {
    if (!$('ready').checked || !$('consent').checked || phase!=='open') return;
    if (!code) code=issueCode();
    remember();
  }
  if (!good(code)) return;
  if (type==='return' && (!$('agree').checked || !row)) return;
  if (type==='week' && (!$('week-consent').checked || !validWeek(row))) return;
  busy=true;
  state();
  notice('');
  const button=$(({join:'join',resume:'continue',return:'send',week:'week-send'})[type]);
  const label=button.textContent;
  button.textContent='Checking…';
  try {
    const payload={action:type,agree:true,code};
    if (row) payload.row=row;
    controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),18000);
    const res=await fetch('/api/field',{method:'POST',credentials:'omit',cache:'no-store',
      redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),
      signal:controller.signal}).finally(()=>clearTimeout(timeout));
    const {message}=await res.json();
    if(!res.ok) {
      if (current==='intro' && (message==='full'||message==='closed')){
        phase=message;closeEntry(problems[phase]);return;
      }
      if (message==='unknown' && type==='resume') {
        code=null;
        try{ sessionStorage.removeItem(slotKey); }catch{}
        show('intro');
        await capacity();
      }
      notice(problems[message]||problems.retry);
      return;
    }
    remember();
    if(message==='joined') show('active');
    else if(message==='saved' || message==='followed'){
      $('line').value='';
      review();
      show('done');
      const completed=message==='followed'||type==='week';
      $('check-in').hidden=completed || Date.now()>WEEK;
      $('week-saved').hidden=!completed;
      if (completed) $('private').hidden=true;
    } else throw Error();
  } catch { notice(problems.retry); }
  finally {busy=false;button.textContent=label;state();}
}
function review(){
  const raw=$('line').value;
  const row=parseLine(raw);
  $('numbers').replaceChildren();
  $('agree').checked=false;
  $('review').hidden=!row;
  $('check').textContent=raw&&!row?'Use the original single line of 18 whole numbers. Nothing has been sent.':'';
  if(row)names.forEach((label,i)=>{
    const pair=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');
    dt.textContent=label;
    dd.textContent=String(row[i]);
    pair.append(dt,dd);$('numbers').append(pair);
  });
  state();
}
const questions=['Did you use an export in real work?', 'Did you return with a second report?', 'Did you accept an incorrect rule?'];
questions.forEach((label,i)=>{
  const group=document.createElement('fieldset'),legend=document.createElement('legend');
  legend.textContent=label;
  group.append(legend);
  for(const value of [1,0]){
    const wrap=document.createElement('label'),input=document.createElement('input');
    input.type='radio';input.name='q'+i;input.value=String(value);
    wrap.append(input,value?'Yes':'No');group.append(wrap);
  }
  $('week-fields').append(group);
});
function weekValues(){
  const flags=questions.map((_,i)=>Number(document.querySelector('input[name="q'+i+'"]:checked')?.value));
  return [...flags,$('minutes').valueAsNumber];
}
for (const id of ['ready','consent','agree','week-consent','week-fields','minutes']) $(id).addEventListener('input',state);
$('join').addEventListener('click',()=>action('join'));
$('continue').addEventListener('click',()=>action('resume'));
$('send').addEventListener('click',()=>action('return',parseLine($('line').value)));
$('week-send').addEventListener('click',()=>action('week',weekValues()));
$('line').addEventListener('input',review);
// Read only plain text on a user-initiated paste. Never truncate a long row to a valid prefix.
$('line').addEventListener('paste',e=>{
  if(!e.clipboardData) return;
  e.preventDefault();
  if(busy) return;
  const plain=e.clipboardData.getData('text/plain');
  const row=parseLine(plain);
  $('line').value=row?row.join('\t'):'';
  review();
  if(!row) $('check').textContent='That wasn’t a single counts row. Nothing was saved or sent.';
});
$('line').addEventListener('drop',e=>e.preventDefault());
async function copy(text,button,wrapper,input,success){
  try {
    await navigator.clipboard.writeText(text);
    $(button).textContent=success;
    $(wrapper).hidden=true;
  } catch {
    $(wrapper).hidden=false;
    $(input).value=text;
    $(input).focus();$(input).select();
  }
}
$('save').addEventListener('click',()=>{
  if (good(code)) copy(publicUrl+'#place='+code,'save','manual-save','saved-url','Private link copied');
});
$('copy-invite').addEventListener('click',()=>copy(invitation+'\n'+publicUrl,'copy-invite','manual-copy','share-value','Public invitation copied'));
if (navigator.share){
  $('share').hidden=false;
  $('share').addEventListener('click',async()=>{
    try {await navigator.share({title:'Try Aftercell',text:invitation,url:publicUrl});}
    catch(e){if(e.name!=='AbortError')$('share-note').textContent='Use Copy public invitation instead.';}
  });
}
if(code) show('resume',false);
else capacity();
if (Date.now()>CLOSE) $('invite').hidden=true;
state();
