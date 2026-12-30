import { compare, parseNumber, roundTo } from '../core/index.js';
import type { Family, Probe } from '../core/index.js';
import type { Model } from './model.js';
import { naturalName } from './model.js';
import { esc, get, icon, show } from './ui.js';

function projections(m: Model, f: Family, q: Probe, value: number) {
  const result = compare(m.plan, f, q, m.decisions, value);
  const main = result.highlight;
  const fmt = (id: number, n: number | null) => n == null ? '—' : esc(m.short(id, n));
  const label = (id: number) => `${esc(m.heading(id))} <span>· ${esc(m.row(id))}</span>`;
  const name = (i: number) => esc(m.describe(f, i, q.target));
  const across = (fn: (i: number) => string) => f.rules.map((_, i) => fn(i)).join('');
  const title = main && /^total$/i.test(m.row(main.cell)) ?
    'total ' + esc(naturalName(m.heading(main.cell))) : main && label(main.cell);
  const gap = main && main.values.length === 2 ? main.values.map(v => fmt(main.cell,v)).join(' vs ') : 'Highest minus lowest result';
  const summary = main
    ? `<strong>${fmt(main.cell, main.spread)}</strong><div>difference in ${title}<small>${m.addr(main.cell)} · ${gap}</small></div>`
    : `<div>${result.undefined ? 'Some results are undefined at this input.' :
      result.unresolved ? 'More decisions are needed.' : 'The results agree at this input.'}<small>Change the input to check another case.</small></div>`;
  const exportable = m.state.pending.every(other => other === f) && !result.undefined && !result.unresolved;
  const subset = result.outcomes.length > 60 ? [...result.outcomes.slice(0, 30), ...result.outcomes.slice(-30)] : result.outcomes;
  return `<div class="spread" aria-live="polite">${icon('split')}${summary}</div>
    <div class="scenario-scroll">
    <table class="scenarios">
      <thead><tr><th>Result</th><th>Now</th>${across(i => `<th>${name(i)}<code>${esc(m.recipe(f, i, q.target))}</code></th>`)}</tr></thead>
      <tbody>${subset.map((r,i) => `${subset.length !== result.outcomes.length && i === 30 ? `<tr><td colspan="${f.rules.length+2}">${result.outcomes.length - 60} more results</td></tr>` : ''}
        <tr class="${r === main ? 'main-outcome' : r.spread ? 'differs' : ''}">
        <th scope="row">${label(r.cell)} <small>${m.addr(r.cell)}</small></th><td>${fmt(r.cell, r.before)}</td>
        ${r.values.map(v => `<td>${fmt(r.cell,v)}</td>`).join('')}</tr>`).join('')}</tbody>
      <tfoot><tr><th colspan="2">${result.undefined || result.unresolved ? '— Pending or undefined' : 'Apply rule and edit'}</th>
        ${across(i => `<td><button class="button primary" data-action="branch" data-value="${value}" data-pick="${i}" aria-label="Apply ${name(i)} and edit ${m.addr(q.input)}">Use rule ${i+1} ${icon('arrow')}</button></td>`)}
      </tr></tfoot>
    </table></div>
    <div class="dialog-actions wrap"><span class="small">${exportable ?
      'Export all rules together. Change one input in Excel to compare them.' :
      'Resolve the other questions and undefined results to export all rules.'}</span>
      <button class="button light" data-action="close">Back to model</button>
      ${exportable ? `<button class="button light compare-save" data-value="${value}" data-action="exportComparison">${icon('download')} Export comparison</button>` : ''}
    </div>`;
}

export function showComparison(m: Model) {
  if (m.panel.type !== 'rule' || !m.panel.question) return;
  const { question: q, family: f } = m.panel;
  const step = Math.abs(q.after - q.before);
  const range = Math.max(Math.abs(q.before) * 0.6, step * 3);
  const low = q.before >= 0 && q.after >= 0 ? Math.max(0, q.before - range) : q.before - range;
  const high = q.before + range;
  const amount = m.short(q.input, q.before);
  const percent = m.table.formats[q.input]?.style === 'percent';
  const formatted = (x: number) => percent ? Number((x * 100).toPrecision(12)) + '%' : String(x);
  const name = esc(m.heading(q.input)) + ' · ' + esc(m.row(q.input));
  show('Compare outcomes', `<p>${f.rules.length === 2 ? 'Both rules' : 'All ' + f.rules.length + ' rules'} fit the same ${f.matches.length} cells. Try a different input to see where the results diverge.</p>
    <div class="scenario-controls">
      <label for="scenarioValue"><b>${name}</b><small>${m.addr(q.input)} · Now ${esc(amount)}</small></label>
      <input type="range" min="${low}" max="${high}" step="${step / 10}" value="${q.after}" id="scenarioRange" aria-label="Test amount for ${name}">
      <input id="scenarioValue" value="${esc(formatted(q.after))}" autocomplete="off" spellcheck="false" inputmode="decimal">
      <button class="icon-button" data-reset title="Reset test" aria-label="Reset test">${icon('reset')}</button>
    </div>
    <div id="projections">${projections(m, f, q, q.after)}</div>`, 'compare-modal');
  const number = get<HTMLInputElement>('scenarioValue'), rangeEl = get<HTMLInputElement>('scenarioRange');
  const output = get('projections');
  let frame = 0;
  const update = (value?: number) => {
    cancelAnimationFrame(frame);
    if (value == null || !Number.isFinite(value)) {
      output.inert = false;
      output.innerHTML = '<p class="problem">Enter a valid number or use the slider.</p>';
      return;
    }
    // Only apply a displayed scenario. Prevent a stale click while a frame is pending.
    output.inert = true;
    frame = requestAnimationFrame(() => {
      output.innerHTML = projections(m, f, q, value);
      output.inert = false;
    });
  };
  rangeEl.addEventListener('input', () => {
    const value = roundTo(rangeEl.valueAsNumber, 8);
    number.value = formatted(value);
    update(value);
  });
  number.addEventListener('input', () => {
    const value = parseNumber(number.value)?.value;
    if (value != null) rangeEl.value = String(value);
    update(value);
  });
  document.querySelector<HTMLButtonElement>('[data-reset]')!.addEventListener('click', () => {
    rangeEl.value = String(q.after);
    number.value = formatted(q.after);
    update(q.after);
  });
}
