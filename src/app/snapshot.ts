import { checkSnapshot, selected } from '../core/index.js';
import type { Grid, SnapshotResult } from '../core/index.js';
import type { Model } from './model.js';
import { esc, icon, show } from './ui.js';

export function invite(m: Model, example: Grid) {
  let canDemo = false;
  if (m.table.width === example[0].length && m.table.height === example.length) {
    try { canDemo = checkSnapshot(m.plan, example).changedCells > 0; } catch { /* labels differ */ }
  }
  show('Check another version', `<p>Test these rules on a second snapshot of the same table. Only the numbers should change. Keep the same labels, blanks and positions.</p>
    <p class="small">The second table stays in this session. The Excel review log records check counts and rule verdicts without including the second table or its file name.</p>
    ${canDemo ? `<div class="sample-options"><button data-action="checkExample">${icon('table')}<span><b>Try the next tour settlement</b>
      <small>Check the rules against a new week of sales</small></span>${icon('next')}</button></div>` : ''}
    <div class="dialog-actions wrap"><button class="button light" data-action="checkPaste">${icon('paste')} Paste table</button>
      <button class="button primary" data-action="checkFile">${icon('upload')} Choose file</button></div>`);
}

const names = {
  supported: 'One rule fits', multiple: 'Still open', fixed: 'Stayed fixed', conflict: 'No match', untested: 'No new test',
};

function group(m: Model, result: SnapshotResult) {
  const f = m.byId.get(result.id)!;
  const current = selected(f, m.decisions);
  const w = result.witness;
  const decision = result.suggestion;
  const first = f.matches[0];
  const focus = w?.cell ?? first;
  const editable = !f.matches.some(id => m.state.edits.has(id)) && !f.exceptions.some(id => m.state.repaired.has(id));
  const options = f.rules.map((_,i) => {
    const n = result.failures[i];
    const value = w?.predictions[i];
    const formula = m.recipe(f,i,focus);
    const name = m.describe(f,i,focus);
    const use = decision === i && current !== i;
    return `<li><div><b>${esc(name)}</b>${name !== formula ? ` <code>${esc(formula)}</code>` : ''}
        <small>${n ? `${n} of ${f.matches.length} differ` : result.checked ? 'All observations match' : 'Inputs unchanged'}${current === i ? ' · Active' : ''}</small></div>
        ${w ? `<span>${value == null ? '—' : esc(m.short(focus,value))}</span>` : ''}
        ${use && editable ? `<button class="button primary" data-action="adopt" data-rule="${f.id}" data-pick="${i}">Use rule</button>` : ''}</li>`;
  }).join('');
  const description = !w ? '' : w.original === w.observed
    ? `<p>${m.addr(focus)} stayed at <b>${esc(m.short(focus,w.observed))}</b> in the second version.</p>`
    : `<p>${m.addr(focus)} changed from <b>${esc(m.short(focus,w.original))}</b> to <b>${esc(m.short(focus,w.observed))}</b> in the second version.</p>`;
  const open = result.status === 'conflict' || result.status === 'fixed' ||
    (f.rules.length>1 && (decision !== current || current == null));
  return `<details class="check-group ${result.status}" ${open ? 'open' : ''}>
    <summary><span>${esc(f.name)} <small>${m.addr(first)} · ${result.checked} tested</small></span>
    <b>${names[result.status]}</b>${icon('down')}</summary>
    ${description}
    <ul>${options}</ul>
    ${!editable ? '<p>Undo edits or repairs in this group before switching rules.</p>' : ''}
    ${result.status === 'multiple' ? '<p>The new values still leave several possibilities, including any unchanged observations.</p>' : ''}
    ${result.status === 'fixed' ? '<p>These results stayed unchanged even when the inputs moved. They may be historical values.</p>' : ''}
    ${result.status === 'conflict' ? '<p>Check the second table. A formula or assumption may have changed.</p>' : ''}
    ${editable && current !== 'values' && ['conflict','fixed','multiple'].includes(result.status)
      ? `<button class="check-keep" data-action="adopt" data-rule="${f.id}" data-pick="values">Keep original values fixed</button>` : ''}
  </details>`;
}

export function showCheck(m: Model) {
  const second = m.second!;
  const report = checkSnapshot(m.plan, second.grid, m.decisions);
  const { replay } = report;
  const sorted = report.groups.sort((a,b) => {
    const score = (r: SnapshotResult) => {
      const f = m.byId.get(r.id)!;
      if (r.status === 'conflict' || r.status === 'fixed') return 0;
      if (r.suggestion != null && r.suggestion !== selected(f,m.decisions)) return 1;
      if (f.rules.length > 1 || r.status === 'multiple') return 2;
      return r.status === 'untested' ? 4 : 3;
    };
    return score(a)-score(b);
  });
  const misses = replay.mismatches.slice(0,5).map(({cell, observed, predicted}) =>
    `<li>${m.addr(cell)} · Model ${predicted == null ? 'undefined' : esc(m.short(cell,predicted))}, observed ${esc(m.short(cell,observed))}</li>`).join('');
  show('Check another version', `<p>${esc(second.name)} · ${report.changedCells} changed cells. The original table is untouched.</p>
    <div class="snapshot-counts">
      <div><strong>${replay.inputs}</strong><span>Changed inputs</span></div>
      <div><strong>${replay.tested ? replay.passed + ' / ' + replay.tested : '—'}</strong><span>Active results matched</span></div>
      <div><strong>${replay.blocked}</strong><span>Waiting for rules</span></div>
    </div>
    ${misses ? `<details class="snapshot-misses"><summary>${replay.mismatches.length} results differ · first ${Math.min(5,replay.mismatches.length)}</summary><ul>${misses}</ul></details>` : ''}
    <p class="small">The counts replay your current rules using the new inputs, ignoring trial edits. The checks below test each rule separately against the numbers in the second table.</p>
    <div class="snapshot-list">${sorted.slice(0,100).map(r=>group(m,r)).join('') || '<p>No formula groups to test.</p>'}</div>
    ${sorted.length > 100 ? `<p class="small">Showing 100 of ${sorted.length} groups. Use the command line for the complete report.</p>` : ''}
    <div class="dialog-actions wrap"><button class="check-keep" data-action="forget">Remove second table</button>
      <button class="button primary" data-action="close">Back to model ${icon('arrow')}</button></div>`, 'check-modal');
}
