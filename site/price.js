'use strict';
// Calculated from the CSV by tools/landing.mjs using compare(), at build time.
const rows = /*PRICE_ROWS*/ [];
const el = id => document.getElementById(id);
const price = el('price');
const money = new Intl.NumberFormat('en-US', { style:'currency', currency:'USD', maximumFractionDigits:0 });
function update() {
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
update();
