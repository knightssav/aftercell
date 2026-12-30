import { simulate } from '../core/index.js';
import { scoreWorkbook } from '../io/score.js';
import type { RecoveryCheck, RecoveryVerdict } from '../io/score.js';
import type { Model } from './model.js';
import { esc, get, icon, show } from './ui.js';

const names: Record<RecoveryVerdict, string> = {
  passed:'Matched edits', on_constant:'Stored value', edit_miss:'Behaved differently',
  cache_mismatch:'Starting numbers differ', unverified:'Unable to test', uninformative:'No change',
};
const format = (n: number) => n.toLocaleString('en-US',{maximumSignificantDigits:12});
const evidence = (r: RecoveryCheck) => {
  const w = r.witness;
  if (!w) return '';
  const edits = w.edits.slice(0,3).map(e=>e.cell + ' ' + format(e.before) + ' → ' + format(e.after));
  return `<p>${edits.join(' · ')}${w.edits.length > 3 ? ' and ' + (w.edits.length-3) + ' more' : ''}</p>
    <p>${r.cell} became <b>${format(w.original)}</b> in the original and <b>${format(w.proposed)}</b> in the model.</p>`;
};
const row = (r: RecoveryCheck) => `<details class="recovery-row" ${r.witness ? 'open' : ''}>
  <summary><b>${r.cell}</b><code class="truncate">${esc(r.proposed)}</code>
  <span ${r.verdict === 'passed' ? '' : 'class="trouble"'}>${names[r.verdict]}</span>${icon('down')}</summary>
  <p>Original · ${r.original ? `<code>${esc(r.original)}</code>` :
    r.verdict === 'on_constant' ? 'No original numeric formula at this position.' : 'Unavailable or unsupported.'}</p>
  <p>Model · <code>${esc(r.proposed)}</code></p>
  ${evidence(r)}
  </details>`;

function downloadCounts(schema: string, mode: 'automatic' | 'assisted', counts: Record<string, number|boolean>) {
  const data = JSON.stringify({schema, mode, counts}, null, 2);
  const url = URL.createObjectURL(new Blob([data],{type:'application/json'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'Aftercell-score.json';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),20_000);
}

/** First-pass evidence is recomputed from the approved input even after trial choices. */
export function showFirstRun(m: Model) {
  if (m.input.quiz) return showScore(m, true);
  const state = simulate(m.plan);
  const counts = {
    attempts:state.formulas.size,
    pending:state.pending.reduce((n,f)=>n+f.matches.length,0),
    questions:state.pending.length,
    exceptions:m.exceptions.size,
    withheld:m.plan.withheld,
  };
  show('First-pass counts', `<p>Automatic proposals on the approved source. This excludes model edits, answers and repairs.</p>
    <div class="snapshot-counts" id="scoreTotals">
      <div><strong>${format(counts.attempts)}</strong><span>Proposed</span></div>
      <div><strong>${format(counts.pending)}</strong><span>Undecided cells</span></div>
      <div><strong>${format(counts.exceptions)}</strong><span>Mismatches</span></div>
    </div>
    <p>${format(counts.questions)} open questions · ${format(counts.withheld)} formulas withheld</p>
    <p>No original formula key. Accuracy is unknown.</p>
    <p class="small">The download contains only the report type, mode and counts. It omits names, addresses, formulas, source values and any image. Nothing is sent.</p>
    <div class="dialog-actions wrap"><button class="button light" id="saveCounts">${icon('download')} Save counts only</button>
    <button class="button primary" data-action="close">Close</button></div>`, 'check-modal score-modal');
  get('saveCounts').onclick = () => downloadCounts('aftercell/observations/1', 'automatic', counts);
}

export function showScore(m: Model, firstRun = false) {
  const quiz = m.input.quiz;
  if (!quiz) return;
  const decisions = firstRun ? {} : m.decisions;
  const report = scoreWorkbook(quiz.bytes, quiz.index, decisions);
  const c = report.counts;
  const total = c.attempts, failed = c.edit_miss + c.cache_mismatch + c.on_constant;
  const unknown = c.unverified + c.uninformative;
  const assisted = !firstRun && (Object.keys(m.decisions.choices ?? {}).length || m.state.repaired.size);
  const rows = report.cells;
  const order = (r: RecoveryCheck) => ['edit_miss','on_constant','cache_mismatch','unverified','uninformative','passed'].indexOf(r.verdict);
  rows.sort((a,b)=>order(a)-order(b));
  const omitted = c.missing + c.nonnumeric;
  show(firstRun ? 'First-pass counts' : 'Test formula recovery', `<p>${assisted ? 'Your current choices are included.' : 'Automatic proposals only.'}
    The model saw only the saved values. This test now checks its rules against the original formulas.</p>
    <div class="snapshot-counts" id="scoreTotals">
      <div><strong>${format(c.passed)}</strong><span>Passed</span></div>
      <div><strong>${format(total)}</strong><span>Proposed</span></div>
      <div><strong>${format(c.original)}</strong><span>Original formulas</span></div>
    </div>
    ${c.original ? '' : '<p>No saved numeric formulas to test. Accuracy is unknown.</p>'}
    <p class="score-note">${format(c.checks)} local edit tests · ${format(failed)} failed proposals · ${format(unknown)} unverified · ${format(c.pending)} undecided cells</p>
    ${c.on_constant ? `<p class="problem">${format(c.on_constant)} proposals landed on cells without an original numeric formula. Fixed historical values can fit a pattern perfectly.</p>` : ''}
    ${omitted ? `<p class="small">Excluded ${format(c.missing)} formulas lacking saved values and ${format(c.nonnumeric)} with non-numeric results.</p>` : ''}
    ${c.budgetExceeded ? '<p class="small">Reached the local test limit. Remaining formula tests count as unverified.</p>' : ''}
    <p class="small">Each test changes direct references in isolation or together. It holds the rest of the sheet fixed, ignores trial edits and can miss valid alternatives. A pass only covers these edits.</p>
    <div class="snapshot-list score-scroll" tabindex="0" role="region" aria-label="Proposals by cell">
      ${rows.slice(0,100).map(row).join('') || '<p>No live formulas to compare. Review the questions, then test again.</p>'}
    </div>
    ${rows.length > 100 ? `<p class="small">Showing 100 of ${format(rows.length)} proposals. Use the command line for all cells.</p>` : ''}
    <div class="dialog-actions wrap"><button class="button light" id="saveCounts">${icon('download')} Save counts only</button>
      <button class="button primary" data-action="close">Back to model ${icon('arrow')}</button></div>`, 'check-modal score-modal');
  get('saveCounts').onclick = () => downloadCounts(report.schema, assisted ? 'assisted':'automatic', c);
}
