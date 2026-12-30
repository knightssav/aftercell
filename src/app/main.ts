import { checkSnapshot } from '../core/index.js';
import { invite, showCheck } from './snapshot.js';
import { showFirstRun, showScore } from './score.js';
import { showComparison } from './compare.js';
import { writeWorkbook } from '../io/workbook.js';
import { writeComparison } from '../io/scenarios.js';
import { parseDelimited } from '../io/delimited.js';
import { asset } from './image.js';
import { Importer, hint } from './import.js';
import { Model } from './model.js';
import type { Input, View } from './model.js';
import { render } from './view.js';
import { errorDialog, esc, get, icon, message, modal, notify, show } from './ui.js';
import type { Icon } from './ui.js';

const examples: Record<string, { title: string; data: string; detail: string }> = JSON.parse(get('sample-data').textContent!);
const file = get<HTMLInputElement>('fileInput');
let model: Model;
const secondGrid = parseDelimited(get('second-data').textContent!);
let verifying = false;
const importer = new Importer(input => {
  if (!verifying) return load(input);
  checkSnapshot(model.plan, input.grid, model.decisions);
  model.second = { grid:input.grid, name:input.name };
  if (input.image) URL.revokeObjectURL(input.image);
  verifying = false;
  render(model);
  showCheck(model);
});
modal.addEventListener('close', () => { if (!modal.open) verifying = false; });

function load(input: Input) {
  const next = new Model(input);
  if (model?.input.image && model.input.image !== input.image) URL.revokeObjectURL(model.input.image);
  model = next;
  if (modal.open) modal.close();
  render(model, 'reveal');
  if (!input.sample) {
    notify(`${model.state.formulas.size} live formulas · ${model.state.pending.length} open question${model.state.pending.length === 1 ? '' : 's'}`);
    get('workbench').scrollIntoView({ block: 'nearest' });
  }
}
function loadSample(name: string) {
  const example = examples[name];
  load({ name: example.title, sample: name, grid: parseDelimited(example.data) });
}
function imageSample(small = false) {
  const png = new File([asset(small ? 'small-pixels' : 'example-pixels')], small ? 'Small print.png' : 'Tour settlement.png', { type: 'image/png' });
  void importer.file(png);
}
function downloadExample() {
  const url = URL.createObjectURL(new Blob([asset('settlement-book')], {
    type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'Compare.xlsx';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url),20_000);
  notify('Tour settlement example. Change B3 in Compare.xlsx to test both fee rules.');
}
function save(compareValue?: number) {
  const readings = model.input.scan?.readings.flat().map(item => ({
    text: item.text, alternate: item.alternate, flagged: item.small || item.confidence < 72,
  }));
  const notes = { readings, against:model.second?.grid };
  const comparing = compareValue != null && model.panel.type === 'rule';
  const bytes = comparing && model.panel.type === 'rule'
    ? writeComparison(model.plan, model.panel.family, model.decisions, compareValue, notes)
    : writeWorkbook(model.plan, model.decisions, notes);
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }));
  const link = document.createElement('a');
  link.href = url;
  const stem = model.input.name.replace(/\.[A-Za-z]+$/, '').replace(/[^\p{L}\p{N}_.-]+/gu, '-').slice(0, 60);
  link.download = (stem || 'Table') + (comparing ? '-Compare.xlsx' : '-Aftercell.xlsx');
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 20_000);
  notify(comparing ? 'Comparison ready. Change B3 in Excel to test every rule.' :
    'Excel file prepared. See Review for the evidence behind each decision.');
}

function exportSheet() {
  if (model.state.errors.size) {
    const id = [...model.state.errors][0];
    show('Resolve an undefined result', `<p>${model.addr(id)} and any dependent cells need valid inputs before exporting.</p>
      <div class="dialog-actions"><button class="button primary" data-action="cell" data-id="${id}">Inspect ${model.addr(id)}</button></div>`);
    return;
  }
  const { state: s } = model;
  const n = s.pending.length;
  const automatic = model.plan.families.filter(f => model.decisions.choices?.[f.id] == null
    && s.formulas.has(f.matches[0]));
  const guessed = automatic.reduce((total,f) => total + f.matches.length,0);
  const count = s.formulas.size;
  const asserted = Object.values(model.decisions.choices ?? {}).some(v => typeof v === 'number');
  const summary = model.second && checkSnapshot(model.plan, model.second.grid, model.decisions).replay;
  const title = n ? (n === 1 ? 'One open question' : n + ' open questions') :
    count === 0 ? 'Export fixed values?' : `Export ${count.toLocaleString('en-US')} ${count === 1 ? 'formula' : 'formulas'}?`;
  const preview = automatic.slice(0,6).map(f => `<li><span>${esc(f.name)} <small>${model.addr(f.matches[0])}</small></span>
    <code>${esc(model.recipe(f))}</code><small>× ${f.matches.length}</small></li>`).join('');
  show(title, `${n ? '<p>Review each open question or leave the undecided cells fixed at their source values.</p>' : ''}
    ${count ? `<div class="export-counts"><span><b>${guessed}</b> inferred</span><span><b>${count-guessed}</b> chosen or repaired</span></div>` : ''}
    ${guessed ? `<p>Check the inferred formulas. A stored number can follow a pattern and still need to stay fixed.</p>
      <details class="export-rules" ${automatic.length < 6 ? 'open' : ''}><summary>Inferred groups · ${automatic.length}</summary>
      <ul>${preview}</ul>${automatic.length > 6 ? '<p class="small">Showing six groups. See Rules for all formulas.</p>' : ''}</details>` : ''}
    ${summary?.mismatches.length ? `<p class="problem">${summary.mismatches.length} results differed in the second snapshot. Check Verify before relying on this model.</p>` : ''}
    ${asserted ? '<p>Your choices are labeled <b>Operator assertion</b> in Excel. The Assertions sheet preserves the competing formulas and compares them using live values.</p>' : ''}
    <p class="small">This creates a new Excel file with Live, Source and Review${asserted ? ' plus Assertions' : ''}. Anyone you share it with can see the approved source values and review log.${model.second ? ' Review includes second-version counts and rule verdicts.' : ''}</p>
    <div class="dialog-actions wrap">${n ? `<button class="button light" data-action="freeze">Keep fixed &amp; export</button>
      <button class="button primary" data-action="pending">Review ${icon('arrow')}</button>` : `<button class="button light" data-action="${count ? 'reviewExport' : 'close'}">${count ? 'Review rules' : 'Cancel'}</button>
      <button class="button primary" data-action="confirmExport">${icon('download')} Export Excel</button>`}</div>`);
}
function exampleMenu() {
  show('Open an example', `<p>Try a values-only table, or read the example screenshot from pixels. Opening a new table replaces this model.</p><div class="sample-options">
    ${Object.entries(examples).map(([key, row]) => `<button data-action="sample" data-sample="${esc(key)}">${icon('table')}<span><b>${esc(row.title)}</b><small>${esc(row.detail)}</small></span>${icon('next')}</button>`).join('')}
    <button data-action="twoContracts">${icon('tick')}<span><b>Two contracts.xlsx</b><small>Test recovery on three sheets with identical values</small></span>${icon('next')}</button>
    <button data-action="samplePng">${icon('photo')}<span><b>Tour settlement.png</b><small>Try the PNG and review each reading</small></span>${icon('next')}</button>
    <button data-action="smallPrint">${icon('photo')}<span><b>Small print.png</b><small>Check hard-to-read numbers against repeated arithmetic</small></span>${icon('next')}</button></div>`);
}
function help() {
  show('How Aftercell works', `<div class="prose">
    <h3>1. Start with values</h3><p>Use the exact values in Excel, CSV or TSV when available. You can also try a cropped image. Paste directly from a spreadsheet with the Paste data button. ${hint} Check the text from the image before rebuilding.</p>
    <h3>2. Review the rules</h3><p>Aftercell tests repeated calculations across rows and columns. Select a green number to see its formula. Amber marks a choice or a possible mismatch. A proposed formula can fit every example and still be wrong.</p>
    <h3>3. Test a change</h3><p>Select a numeric input and try a new value. When two rules fit, Aftercell looks for an edit that would separate them. Pick the behavior you recognize or keep the original values.</p>
    <h3>4. Check a second version</h3><p>Use Verify to compare the proposed rules with another copy of the same table. Keep labels, row order and blanks aligned. Test results cover the changed examples only. You can apply a supported rule or leave the source fixed.</p>
    <h3>5. Test an intact workbook</h3><p>For XLSX files, Test recovery compares the proposals with the original formulas after inference. It tests direct edits on a limited set of arithmetic functions. For any table, Source → First-pass counts omits filenames, addresses, formulas and values. It ignores your model edits and choices.</p>
    <h3>6. Take it with you</h3><p>Export a new Excel workbook with approved observations and a review log. A selected rule is labeled Operator assertion. The Assertions sheet preserves other candidates. Use Compare outcomes to export whole competing models. You can undo changes until you close this file or open another table.</p>
    <h3>Limits</h3><p>Designed for English-language numeric tables with a period as the decimal mark, at least three varied rows or columns, and results to the right or below. Supports common arithmetic, totals, rate calculations and some running balances. Original formulas, cross-sheet lookups, formatting and business intent cannot be recovered reliably. Check financial models independently.</p>
    </div><div class="dialog-actions"><button class="button light" data-action="examples">Try an example</button><button class="button primary" data-action="close">Got it</button></div>`);
}
function about(privacy = false) {
  show(privacy ? 'Your files stay on this device' : 'About Aftercell', `<div class="prose">
    <p>All processing happens in this browser. The offline file contains its fonts, recognition model and spreadsheet engine. It makes no network requests and keeps no account, analytics or persistent table history.</p>
    <p>Closing the page clears the working session. Exported workbooks include the source values and decision log. Check every sheet before sharing.</p>
    <h3>Aftercell 0.1</h3><p>Formula recovery is a best-effort reconstruction. Review the proposed behavior with someone who knows the table.</p>
    <details><summary>Software and model credits</summary><pre>${esc(get('notices').textContent)}</pre></details>
    </div><div class="dialog-actions"><button class="button primary" data-action="close">Close</button></div>`);
}

function command(el: HTMLElement) {
  get('toast').classList.remove('visible');
  const action = el.dataset.action;
  const id = Number(el.dataset.id);
  const f = model.byId.get(el.dataset.rule || '');
  const m = model;
  let focus: 'panel' | 'entry' | 'reveal' | undefined;
  switch (action) {
    case 'file': verifying = false; file.click(); return;
    case 'checkVersion':
      if (m.second) { verifying = false; showCheck(m); }
      else { verifying = true; invite(m, secondGrid); }
      return;
    case 'checkPaste': verifying = true; importer.paste(); return;
    case 'checkFile': verifying = true; file.click(); return;
    case 'checkExample':
      verifying = false; m.second = {name:'Tour settlement · Next week',grid:secondGrid};
      render(m); showCheck(m); return;
    case 'forget':
      m.second = undefined; verifying = false; modal.close(); render(m);
      notify('Removed the second table. Your rule choices are unchanged.'); return;
    case 'adopt':
      if (m.second && f) {
        m.choose(f, el.dataset.pick === 'values' ? 'values' : Number(el.dataset.pick));
        m.overview(); render(m); showCheck(m);
      }
      return;
    case 'paste': importer.paste(); return;
    case 'ingest': importer.confirmPaste(); return;
    case 'approve': importer.approve(); return;
    case 'useSheet': importer.useSheet(); return;
    case 'correct': importer.review(m.input); return;
    case 'alternate': importer.alternate(id); return;
    case 'crossCheck': {
      const i = Number(el.dataset.n ?? 0);
      importer.nextCheck(i);
      el.dataset.n = String(i + 1);
      return;
    }
    case 'doubt': {
      const doubts = [...modal.querySelectorAll<HTMLInputElement>('input.doubt')];
      const n = Number(el.dataset.n ?? '0');
      const target = doubts[n % doubts.length];
      if (target) { target.focus(); target.select(); }
      el.dataset.n = String(n + 1);
      return;
    }
    case 'close': modal.close(); return;
    case 'help': help(); return;
    case 'about': about(); return;
    case 'privacy': about(true); return;
    case 'examples': exampleMenu(); return;
    case 'sample': loadSample(el.dataset.sample!); return;
    case 'downloadExample': downloadExample(); return;
    case 'samplePng': imageSample(); return;
    case 'smallPrint': imageSample(true); return;
    case 'twoContracts': void importer.file(new File([asset('test-workbook')], 'Two contracts.xlsx')); return;
    case 'firstRun': showFirstRun(m); return;
    case 'scoreOriginal': showScore(m); return;
    case 'export': exportSheet(); return;
    case 'reviewExport': modal.close(); m.view = 'rules'; focus = 'reveal'; break;
    case 'confirmExport': modal.close(); save(); return;
    case 'freeze': modal.close(); m.keepPending(); save(); break;
    case 'model': case 'rules': case 'source':
      m.view = action as View;
      focus = 'reveal';
      break;
    case 'pending':
      modal.close(); m.view = 'model'; m.overview(); focus = 'panel'; break;
    case 'keep': m.keep(id); focus = 'panel'; break;
    case 'revisit':
      if (m.exceptions.has(id)) m.panel = { type: 'exception', id, family: m.exceptions.get(id)! };
      focus = 'panel'; break;
    case 'intro': m.panel = { type: 'intro' }; break;
    case 'undo': case 'redo': m.history(action === 'undo'); break;
    case 'reset': m.reset(); focus = 'reveal'; break;
    case 'cell':
      modal.close(); m.view = 'model'; m.focusCell(id); focus = 'entry'; break;
    case 'rule':
      if (!f) return;
      m.focusRule(f); focus = 'panel'; break;
    case 'choose': {
      if (!f) return;
      const pick = el.dataset.pick === 'values' ? 'values' : Number(el.dataset.pick);
      m.choose(f, pick); focus = 'panel';
      notify(pick === 'values' ? 'Kept the observed values.' : 'Operator assertion · ' + m.recipe(f, pick) + ' for ' + f.matches.length + ' matching cells.');
      break;
    }
    case 'compare': showComparison(m); return;
    case 'exportComparison': {
      const value = Number(el.dataset.value);
      if (m.panel.type !== 'rule' || !Number.isFinite(value)) return;
      show('Keep every rule in Excel', `<p>Change the blue cell <b>B3</b> on Compare. All ${m.panel.family.rules.length} models recalculate side by side. They share the other inputs on the Inputs sheet.</p>
        <p>These are inferred possibilities. Check the formulas and any changes before using the results.</p>
        <p class="small">This workbook includes the approved source values and review log.${m.second ? ' Review includes second-version counts and rule verdicts.' : ''} No rule is chosen here.</p>
        <div class="dialog-actions wrap"><button class="button light" data-action="compare">Back</button>
        <button class="button primary" data-action="saveComparison" data-value="${value}">${icon('download')} Save comparison</button></div>`);
      return;
    }
    case 'saveComparison': {
      modal.close(); save(Number(el.dataset.value)); return;
    }
    case 'branch':
      m.applyBranch(Number(el.dataset.pick), Number(el.dataset.value));
      modal.close(); focus = 'panel';
      notify('Applied one rule and the test value. Undo restores both.');
      break;
    case 'try':
      if (m.panel.type !== 'preview') return;
      m.edit(m.panel.question.input, m.panel.question.after); focus = 'panel'; break;
    case 'repair': case 'unrepair': m.repair(id, action === 'repair'); focus = 'panel'; break;
    case 'restore': m.edit(id, m.table.values[id]!); break;
    case 'pageNext': case 'pageBack':
      m.page = Math.min(m.pages - 1, Math.max(0, m.page + (action === 'pageNext' ? 1 : -1))); break;
    default: return;
  }
  render(m, focus);
  if (action === 'pageNext' || action === 'pageBack') get('grid-scroll').scrollTop = 0;
}

for (const node of document.querySelectorAll<HTMLElement>('[data-icon]')) node.innerHTML = icon(node.dataset.icon as Icon);
document.addEventListener('click', event => {
  if (!(event.target instanceof Element)) return;
  const el = event.target.closest<HTMLElement>('[data-action]');
  if (el) {
    try { command(el); } catch (error) { errorDialog(error); }
  }
});
document.addEventListener('submit', e => {
  e.preventDefault();
  if (!(e.target instanceof HTMLFormElement) || e.target.id !== 'editForm') return;
  try {
    const id = Number(e.target.dataset.id);
    model.edit(id, get<HTMLInputElement>('numberEntry').value);
    render(model, 'panel');
    notify('Updated ' + model.addr(id) + '. ' + model.state.changed.size + ' cells differ from the source.');
  } catch (err) { get('editError').textContent = message(err); }
});
file.addEventListener('change', () => {
  const item = file.files?.[0];
  if (item) void importer.file(item);
  file.value = '';
});
modal.addEventListener('focusin', event => {
  if (event.target instanceof HTMLInputElement && event.target.dataset.draft) importer.mark(Number(event.target.dataset.draft));
});
modal.addEventListener('change', e => {
  if (e.target instanceof HTMLSelectElement && e.target.id === 'sheetChoice') {
    try { importer.chooseSheet(Number(e.target.value)); } catch (error) { errorDialog(error); }
  }
});
document.addEventListener('paste', e => {
  const image = e.clipboardData?.files[0];
  if (image?.type.startsWith('image/')) { e.preventDefault(); void importer.file(image); return; }
  if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement || modal.open) return;
  const text = e.clipboardData?.getData('text/plain');
  if (text) { e.preventDefault(); importer.paste(text); }
});
let depth = 0;
document.addEventListener('dragenter', e => {
  if (modal.open || !e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault(); depth++; get('veil').hidden = false;
});
document.addEventListener('dragover', e => { e.preventDefault(); });
document.addEventListener('dragleave', () => {
  if (--depth <= 0) { depth = 0; get('veil').hidden = true; }
});
document.addEventListener('drop', e => {
  e.preventDefault();
  depth = 0; get('veil').hidden = true;
  const data = e.dataTransfer?.files[0];
  if (data && !modal.open) void importer.file(data);
});
document.addEventListener('keydown', e => {
  if (modal.open || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault(); model.history(!e.shiftKey); render(model); return;
  }
  if (!(e.target instanceof HTMLButtonElement) || !e.target.classList.contains('grid-cell')) return;
  const w = model.table.width, id = Number(e.target.dataset.id);
  const delta: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: w, ArrowUp: -w, Home: -(id % w), End: w - 1 - id % w };
  if (!(e.key in delta)) return;
  e.preventDefault();
  const to = id + delta[e.key];
  if (to < 0 || to >= model.table.raw.length) return;
  model.moveTo(to);
  const selector = `.grid-cell[data-id="${to}"]`;
  if (!document.querySelector(selector)) render(model);
  const button = document.querySelector<HTMLButtonElement>(selector);
  if (button) {
    e.target.tabIndex = -1; button.tabIndex = 0; button.focus();
    button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
});
loadSample('box-office');
