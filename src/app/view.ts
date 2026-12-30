import { columnLabel, display, excel, selected } from '../core/index.js';
import type { Model } from './model.js';
import { renderPanel } from './panels.js';
import { esc, get, icon } from './ui.js';

function top(m: Model) {
  const sample = m.input.sample;
  return `<div class="topbar">
    <div class="title-actions">
      <button class="doc-name" data-action="examples" aria-label="Open examples or switch tables">
        <span class="doc-icon">${icon(m.input.image ? 'photo' : 'table')}</span>
        <span class="truncate">${esc(m.input.name)}</span>${icon('down')}</button>
      ${sample ? '<span class="sample-chip">Example</span>' : ''}
      ${sample === 'box-office' ? `<button class="scan-button" data-action="downloadExample">${icon('download')}<span>Compare.xlsx</span></button>` : ''}
      ${m.input.quiz ? `<button class="scan-button" data-action="scoreOriginal">${icon('tick')}<span>Test recovery</span></button>` :
       !sample ? `<button class="scan-button" data-action="correct">${icon('edit')}<span>Edit source</span></button>` : ''}
    </div>
    <div class="work-actions">
      <button class="icon-button" aria-label="Undo" title="Undo" data-action="undo" ${m.undo.length ? '' : 'disabled'}>${icon('undo')}</button>
      <button class="icon-button" aria-label="Redo" title="Redo" data-action="redo" ${m.redo.length ? '' : 'disabled'}>${icon('redo')}</button>
      <button class="icon-button" aria-label="Reset model" title="Reset model" data-action="reset" ${m.undo.length || m.redo.length ? '' : 'disabled'}>${icon('reset')}</button>
      <span class="sep"></span>
      <button class="button primary export" data-action="export">${icon('download')}Export Excel</button>
    </div>
  </div>`;
}

function tabs(m: Model) {
  const fs = m.plan.families.length;
  return `<div class="tabs" role="group" aria-label="Workbench views">
    <button data-action="model" aria-pressed="${m.view === 'model'}">${icon('table')}Live model</button>
    <button data-action="source" aria-pressed="${m.view === 'source'}">${icon('source')}Source</button>
    <button data-action="rules" aria-pressed="${m.view === 'rules'}">${icon('fx')}Rules <span class="count">${fs}</span></button>
    <button data-action="checkVersion" title="Test the rules on another version of the table">${icon('tick')}${m.second ? 'Checked' : 'Verify'}</button>
    <span class="dimensions">${m.table.height.toLocaleString('en-US')} rows × ${m.table.width} columns</span>
  </div>`;
}

function highlights(m: Model) {
  const focused = new Set<number>(), inputs = new Set<number>();
  const p = m.panel;
  if (p.type === 'rule' || p.type === 'preview') {
    if (p.question) {
      inputs.add(p.question.input);
      focused.add(p.question.target);
    } else p.family.matches.forEach(id => focused.add(id));
  } else if (p.type === 'cell' || p.type === 'exception') {
    focused.add(p.id);
    m.state.formulas.get(p.id)?.refs.forEach(id => inputs.add(id));
  } else if (p.type === 'impact') focused.add(p.origin);
  return { focused, inputs };
}

function grid(m: Model) {
  const { table: t, state: s } = m, { width: w } = t;
  const isSource = m.view === 'source';
  if (isSource && m.input.image) return `<div id="grid-scroll" class="original-pixels">
    <img src="${esc(m.input.image)}" alt="Original imported table. Select Correct the table to inspect the recognized text."/>
    <button data-action="correct" class="button light">${icon('edit')} Review recognized text</button></div>`;
  const { focused, inputs } = highlights(m);
  const rows: string[] = [];
  for (let r = m.page * m.pageSize; r < Math.min(t.height, (m.page + 1) * m.pageSize); r++) {
    const cells: string[] = [];
    let total = false;
    for (let c = 0; c < w; c++) {
      const id = r * w + c;
      const value = t.values[id], addr = m.addr(id), f = s.owners.get(id), calc = s.formulas.get(id);
      let text = String(t.raw[id] ?? ''), title = '', kind = value == null ? 'label' : 'number';
      if (!isSource && value == null && s.repaired.has(id)) kind = 'number';
      if (!isSource && (value != null || s.repaired.has(id))) {
        const style = m.format(id);
        if (s.errors.has(id)) { kind += ' issue'; text = 'Error'; title = 'Undefined calculation'; }
        else if (s.blocked.has(id)) { kind += ' issue'; text = 'Pending'; title = 'A decision is needed'; }
        else {
          text = display(s.values[id]!, style ? { ...style, grouped: style.grouped || style.style === 'money' } : style);
          if (calc) {
            kind += ' computed';
            title = excel(calc, w);
            if ((f?.total && f.axis === 'row') || s.linkedTotals.has(id)) total = true;
          } else if (f) { kind += ' issue'; title = 'Review possible formulas'; }
          else if (m.exceptions.has(id) && !s.kept.has(id)) { kind += ' issue mismatch'; title = 'Check this exception'; }
          else { kind += ' input'; title = 'Edit input'; }
        }
        if (s.changed.has(id) && !s.blocked.has(id) && !s.errors.has(id)) kind += ' changed';
        if (s.repaired.has(id)) kind += ' corrected';
      }
      if (!isSource && value == null && !s.repaired.has(id) && m.exceptions.has(id) && !s.kept.has(id)) {
        kind = 'number issue mismatch';
        title = 'Check possible missing value';
        text = 'Missing?';
      }
      if (!isSource) {
        if (focused.has(id)) kind += ' focus-cell';
        if (inputs.has(id)) kind += ' operand';
      }
      const content = `<span class="cell-value">${esc(text)}</span>`;
      const target = (r === m.page * m.pageSize && c === 0) || focused.has(id);
      cells.push(`<td class="${kind}">${isSource ? content :
        `<button class="grid-cell" data-action="cell" data-id="${id}" tabindex="${target ? '0' : '-1'}"
          title="${esc(addr + (title ? ' · ' + title : ''))}" aria-label="${esc([addr, text || 'empty', title].filter(Boolean).join(', '))}">${content}</button>`}</td>`);
    }
    rows.push(`<tr class="${total ? 'total-row' : ''} ${r === 0 ? 'first-row' : ''}"><th scope="row">${r + 1}</th>${cells.join('')}</tr>`);
  }
  const letters = Array.from({ length: w }, (_, i) => `<th scope="col">${columnLabel(i)}</th>`).join('');
  return `<div id="grid-scroll" class="grid-scroll" tabindex="0" role="region" aria-label="${isSource ? 'Original' : 'Editable'} data">
    <table class="sheet ${isSource ? 'static' : ''}" aria-label="${esc(m.input.name)}"><thead><tr><th></th>${letters}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

function summary(m: Model) {
  const pending = m.state.pending.length, checked = m.state.formulas.size;
  const openExceptions = [...m.exceptions.keys()].filter(k => !m.state.repaired.has(k) && !m.state.kept.has(k));
  const issues = pending + openExceptions.length;
  const changes = m.state.changed.size;
  const original = m.view === 'source';
  return `<div class="legend">
    ${original ? `<span>${m.input.image ? 'Image as imported' : 'Values before model changes'}</span>` : `
      <button data-action="rules"><i class="swatch calc"></i>${checked.toLocaleString('en-US')} live ${checked === 1 ? 'formula' : 'formulas'}</button>
      <span><i class="swatch data"></i>Inputs</span>
      ${issues ? `<button data-action="pending"><i class="swatch question"></i>${pending ? pending + ' question' + (pending !== 1 ? 's' : '') : ''}${pending && openExceptions.length ? ' · ' : ''}${openExceptions.length ? openExceptions.length + ' mismatch' + (openExceptions.length === 1 ? '' : 'es') : ''}</button>` : ''}
      ${changes ? `<span class="edited">${changes} changed</span>` : ''}`}
    ${m.pages > 1 && !(original && m.input.image) ? `<div class="pager">
      <button class="icon-button" aria-label="Previous rows" data-action="pageBack" ${m.page === 0 ? 'disabled' : ''}>${icon('prev')}</button>
      ${m.page + 1} / ${m.pages}
      <button class="icon-button" aria-label="Next rows" data-action="pageNext" ${m.page >= m.pages - 1 ? 'disabled' : ''}>${icon('next')}</button>
    </div>` : ''}
    ${!original && m.pages === 1 && m.view === 'model' ? '<span class="tip">Select any cell</span>' : ''}
  </div>`;
}

function rules(m: Model) {
  const families = m.plan.families;
  const pending = m.state.pending;
  if (!families.length) return '<div class="empty-state">No repeated formulas detected.</div>';
  const sorted = [...pending, ...families.filter(f => selected(f, m.decisions) != null)];
  return `<div id="grid-scroll" class="rule-list">
    ${sorted.map(f => {
      const pick = selected(f, m.decisions);
      const label = pick === 'values' ? 'Fixed' : pick == null ? 'Review' : m.decisions.choices?.[f.id] != null ? 'Assertion' : 'Inferred';
      const code = m.recipe(f, typeof pick === 'number' ? pick : 0);
      const active = m.panel.type === 'rule' && m.panel.family === f;
      return `<button class="rule-line${active ? ' current' : ''}" data-action="rule" data-rule="${f.id}">
        <span class="truncate"><b>${esc(f.name)}</b><small>${m.addr(f.matches[0])} · ${f.matches.length} ${f.matches.length === 1 ? 'match' : 'matches'}${f.exceptions.length ? ' · ' + f.exceptions.length + ' to check' : ''}</small></span>
        <code class="truncate">${esc(code)}${f.rules.length > 1 ? '  +' + (f.rules.length - 1) : ''}</code>
        <span class="rule-state ${pick == null ? 'open' : ''}">${label}</span>${icon('next')}</button>`;
    }).join('')}
    ${m.plan.withheld ? `<p class="note">${m.plan.withheld} possible formulas withheld by the replay check.</p>` : ''}
    <p class="note">Matching the starting numbers does not prove the original intent. Select any group to review it or keep it fixed.</p>
  </div>`;
}

export function render(m: Model, focus?: 'entry' | 'panel' | 'reveal') {
  const el = get('workbench');
  const before = get('grid-scroll');
  const oldLeft = before?.scrollLeft ?? 0, oldTop = before?.scrollTop ?? 0;
  const prev = document.activeElement as HTMLElement;
  const last = prev?.dataset.action, lastId = prev?.dataset.id;
  el.innerHTML = `${top(m)}<div class="deck deck-${m.view}">
    <div class="desk">${tabs(m)}${m.view === 'rules' ? rules(m) : grid(m)}${summary(m)}</div>
    <aside class="inspector" id="inspector" aria-label="Model details" tabindex="-1">${renderPanel(m)}</aside>
    </div>`;
  const scroller = get('grid-scroll');
  if (scroller) {
    scroller.scrollLeft = oldLeft; scroller.scrollTop = oldTop;
    if (focus === 'reveal') {
      const selected = scroller.querySelector<HTMLElement>('.focus-cell, .current');
      if (selected) {
        const box = selected.getBoundingClientRect(), area = scroller.getBoundingClientRect();
        if (box.left < area.left + 34 || box.right > area.right)
          scroller.scrollLeft += box.left - area.left - Math.max(36, (area.width - box.width) * 0.5);
        if (box.top < area.top + 28 || box.bottom > area.bottom) scroller.scrollTop += box.top - area.top - 64;
      }
    }
  }
  if (focus === 'entry' && get('numberEntry')) {
    const input = get<HTMLInputElement>('numberEntry');
    input.focus({ preventScroll: true });
    input.select();
  } else if (focus === 'panel' || focus === 'entry') get('inspector').focus({ preventScroll: true });
  else if (last && /^[a-zA-Z]+$/.test(last) && !lastId)
    el.querySelector<HTMLElement>('[data-action="' + last + '"]')?.focus({ preventScroll: true });
  else if (lastId && /^\d+$/.test(lastId))
    el.querySelector<HTMLElement>('[data-id="' + lastId + '"]')?.focus({ preventScroll: true });
  if ((focus === 'entry' || focus === 'panel') && matchMedia('(max-width: 930px)').matches)
    get('inspector').scrollIntoView({ block: 'nearest' });
}
