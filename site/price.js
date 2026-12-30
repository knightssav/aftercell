'use strict';
// Calculated from the CSV by tools/landing.mjs using compare(), at build time.
const rows = /*PRICE_ROWS*/ [];
const el = id => document.getElementById(id);
const price = el('price');
const copy = el('copy');
let copyRequest = 0;
// This landing page has no access to a user's workbook. Only the whole-dollar
// ticket price of the built-in sample may appear in a link.
function sharedPrice() {
  const m = /^#price=([1-9][0-9]{1,2})$/.exec(location.hash);
  return m && +m[1]>=+price.min && +m[1]<=+price.max ? m[1] : null;
}
function openSample() {
  const shared = sharedPrice();
  if (shared) price.value = shared;
  update();
}
const money = new Intl.NumberFormat('en-US', { style:'currency', currency:'USD', maximumFractionDigits:0 });
function update() {
  copyRequest++;
  copy.textContent = 'Copy price link';
  el('manual').hidden = true;
  el('sample-url').value = '';
  if (sharedPrice() && sharedPrice() !== price.value) {
    history.replaceState(null, '', '#price='+price.value);
  }
  const n = Number(price.value);
  const [pctFee, flatFee, pct, flat, gap] = rows[n - Number(price.min)];
  for (const [name,value] of Object.entries({pctFee,flatFee,pct,flat,gap,shown:n})) {
    el(name).textContent = money.format(value);
  }
  price.setAttribute('aria-valuetext',money.format(n));
  el('why').textContent = pct === flat ? 'Both deals pay the same.' :
    (pct > flat ? 'The percentage deal pays more.' : 'The per-ticket deal pays more.');
  for (const b of document.querySelectorAll('[data-price]'))
    b.setAttribute('aria-pressed', String(b.dataset.price === price.value));
}
price.addEventListener('input',update);
for (const b of document.querySelectorAll('[data-price]'))
  b.addEventListener('click',() => { price.value=b.dataset.price; update(); });
el('reset').addEventListener('click',() => { price.value='50'; update(); });
copy.addEventListener('click',async()=>{
  const request = ++copyRequest;
  const url = 'https://aftercell-xlsx.vercel.app/#price='+String(Number(price.value));
  try {
    await navigator.clipboard.writeText(url);
    if (request !== copyRequest) return;
    copy.textContent = 'Link copied';
    el('manual').hidden = true;
  } catch {
    if (request !== copyRequest) return;
    el('manual').hidden = false;
    el('sample-url').value = url;
    el('sample-url').focus();
    el('sample-url').select();
  }
});
window.addEventListener('hashchange',openSample);
openSample();
