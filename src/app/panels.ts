import { excel, selected } from '../core/index.js';
import type { Family, Probe } from '../core/index.js';
import { naturalName } from './model.js';
import type { Model } from './model.js';
import { esc, icon } from './ui.js';

const plur = (n: number, noun: string) => n.toLocaleString('en-US') + ' ' + noun + (n === 1 ? '' : 's');
const ruleButton = (f: Family, name = 'Review this rule') =>
  `<button class="inline-action" data-action="rule" data-rule="${f.id}">${esc(name)} ${icon('next')}</button>`;

export function cellLink(model: Model, id: number, extra = '') {
  return `<button data-action="cell" data-id="${id}" class="ref">${model.addr(id)}${esc(extra)}</button>`;
}

function probePrompt(m: Model, q: Probe, f: Family) {
  const name = f.axis === 'column' ? m.heading(q.input) : m.row(q.input);
  const label = f.axis === 'column' ? m.row(q.input) : m.heading(q.input);
  const variants = f.rules.length === 2 ? 'Both rules' : f.rules.length + ' rules';
  const count = plur(f.matches.length, f.axis === 'column' ? 'row' : 'column');
  const all = f.exceptions.length ? '' : 'all ';
  return `<h2>What’s the ${esc(naturalName(f.name))}?</h2>
    <p class="question-copy">${variants} fit ${all}${count}. Which result would you expect if ${esc(naturalName(name))} changed for ${esc(label)}?</p>
    <div class="test-change"><span>${esc(name)}</span>
    <span class="change-numbers">${esc(m.short(q.input, q.before))} ${icon('arrow')} <b>${esc(m.short(q.input, q.after))}</b></span></div>`;
}

function reviewPanel(m: Model, f: Family, q: Probe | null) {
  const index = selected(f, m.decisions), pending = m.state.pending.length;
  const ask = index == null;
  const reason = {
    gaps: 'Some examples have gaps or mismatches. Only matching cells can become formulas.',
    constant: 'The rate comes from the numbers. Check that it should stay fixed when an input changes.',
    boundary: 'The operands may cross into a different section of the table.',
    weak: 'The inputs move together, so the rows give limited independent evidence.',
  };
  const explanation = f.review ? reason[f.review] : 'Only the matching cells will use this rule.';
  const edited = f.matches.filter(id => m.state.edits.has(id)).length;
  const standard = `<h2>${ask ? 'Check ' : ''}${esc(f.name)}</h2>
    <p>${f.matches.length + (f.matches.length === 1 ? ' match' : ' matches')}${f.exceptions.length ? ' · ' + plur(f.exceptions.length, 'exception') : ''}.
      ${f.rules.length > 1 ? 'Several rules agree. Review the references or keep the values fixed.' : explanation}</p>`;
  return `<div class="panel-label">${icon(ask ? 'split' : 'fx')}
      ${ask ? (pending === 1 ? 'One question' : pending + ' to review') : 'Formula group'}
      <span class="pill-code">${m.addr(f.matches[0])}${f.matches.length > 1 ? '–' + m.addr(f.matches.at(-1)!) : ''}</span></div>
    ${q ? probePrompt(m, q, f) : standard}
    ${edited ? `<p>Choosing a formula replaces ${plur(edited,'edit')} in this group. You can undo this.</p>` : ''}
    ${f.blocks ? `<p>The same pattern appears in ${f.blocks} separate blocks with different rates.</p>` : ''}
    <div class="choices">${f.rules.map((rule, i) => {
      const formula = m.recipe(f, i, q?.target);
      const label = m.describe(f, i, q?.target);
      return `<button data-action="choose" data-rule="${f.id}" data-pick="${i}" class="choice${index === i ? ' picked' : ''}">
        <span><strong>${esc(label)}</strong>${label === formula ? '' : `<code>${esc(formula)}</code>`}</span>
        <span class="amount">${q ? esc(m.short(q.target, q.outputs[i])) : rule.op === 'scale' ? 'Use' : ''}${icon(index === i ? 'check' : 'next')}</span>
      </button>`;
    }).join('')}</div>
    ${f.truncated ? '<p>Showing the first eight candidates.</p>' : ''}
    ${q && index !== 'values' ? `<button class="compare-link" data-action="compare">${icon('split')} Compare outcomes ${icon('next')}</button>` : ''}
    <button class="subtle" data-action="choose" data-rule="${f.id}" data-pick="values">${index === 'values' ? 'Values kept' : 'Keep these values fixed'}</button>
    ${f.exceptions.length ? `<button class="subtle" data-action="cell" data-id="${f.exceptions[0]}">Inspect mismatch ${m.addr(f.exceptions[0])}</button>` : ''}`;
}

function introduction(m: Model) {
  const count = m.state.formulas.size;
  const first = [...m.state.formulas].find(([, calc]) => calc.refs.some(ref =>
    !m.state.owners.has(ref) && m.table.values[ref] != null));
  const id = first?.[1].refs.find(ref => !m.state.owners.has(ref) && m.table.values[ref] != null);
  if (!count) return `<div class="panel-label">${icon('table')} Values only</div>
    <h2>${m.plan.families.length ? 'All values are fixed.' : 'No clear pattern.'}</h2>
    <p>${m.plan.families.length ? 'Select a rule to switch those values to formulas.' : 'Try a table with three or more varied rows and the calculated amounts on the right, or a labelled total at the bottom.'}</p>
    <button class="button side-cta" data-action="${m.plan.families.length ? 'rules' : 'paste'}">${m.plan.families.length ? 'Review formulas' : 'Paste a table'} ${icon('arrow')}</button>`;
  return `<div class="panel-label">${icon('tick')} Ready to test</div>
    <h2>${plur(count, 'formula')}<br>matched the table.</h2>
    <p>Select a number to change an input or inspect a formula. The Source tab keeps your starting values.</p>
    ${id == null ? '' : `<button class="button side-cta" data-action="cell" data-id="${id}">Edit ${esc(m.heading(id))} · ${m.addr(id)} ${icon('arrow')}</button>`}
    <button class="subtle" data-action="rules">Review all formulas</button>`;
}

function inspect(m: Model, id: number) {
  const { state, table } = m;
  const calc = state.formulas.get(id), family = state.owners.get(id) || m.byCell.get(id);
  const name = family?.name ?? m.heading(id);
  const label = `<div class="panel-label">${icon(calc ? 'fx' : 'edit')} ${m.addr(id)} · ${calc ? (family && typeof m.decisions.choices?.[family.id] === 'number' ? 'Operator assertion' : 'Formula') : 'Input'}</div>
    <h2>${esc(name)}</h2>`;
  if (calc) {
    const linked = state.linkedTotals.get(id);
    const nums = calc.refs.filter(k => state.values[k] != null);
    return `${label}<div class="formula-text"><code>${esc(excel(calc, table.width))}</code>
      <b>${state.blocked.has(id) ? 'Pending' : state.errors.has(id) ? 'Undefined' : esc(m.text(id))}</b></div>
      <p>Uses ${plur(nums.length, 'numeric cell')}. ${family ? `${family.matches.length} observed ${family.matches.length === 1 ? 'value fits' : 'values fit'} this rule.` : ''}</p>
      <div class="refs">${nums.slice(0, 8).map(k => cellLink(m, k, ' · ' + m.text(k))).join('')}
      ${nums.length > 8 ? `<span>+${nums.length - 8} more</span>` : ''}</div>
      ${linked != null ? `<p>This total became live with your repair of ${m.addr(linked)}.</p>
        <button class="subtle" data-action="unrepair" data-id="${linked}">Undo both repairs</button>` : ''}
      ${family?.blocks ? `<p>Supported by ${family.blocks} repeated blocks with different rates.</p>` : ''}
      ${state.repaired.has(id) ? `<button class="subtle" data-action="unrepair" data-id="${id}">Restore ${table.values[id] == null ? 'original blank' : 'observed ' + esc(m.text(id, table.values[id]))}${family?.reconciliation ? ' and fixed total' : ''}</button>` : ''}
      ${family ? ruleButton(family, 'Change this group') : ''}`;
  }
  if (state.kept.has(id)) return `${label}<p>You kept the original ${table.values[id] == null ? 'blank' : 'reading of ' + esc(m.text(id))}.</p>
    <button class="button side-cta" data-action="revisit" data-id="${id}">Review this exception</button>`;
  if (table.values[id] == null) return `<div class="panel-label">${icon('table')} ${m.addr(id)} · Source</div>
    <h2>${esc(table.raw[id] || 'Empty cell')}</h2><p>Only numeric inputs can change in the model. To correct labels or readings, edit the source table.</p>
    <button data-action="correct" class="button side-cta">Edit source table</button>`;
  const n = state.values[id]!;
  const input = table.formats[id]?.style === 'percent' ? Number((n * 100).toPrecision(12)) + '%' : String(n);
  return `${label}<p>${esc(m.row(id))} · Source ${esc(m.short(id, table.values[id]!))}</p>
    <form id="editForm" data-id="${id}" class="edit-form">
    <label for="numberEntry">Test a new value</label>
    <input id="numberEntry" inputmode="decimal" autocomplete="off" value="${esc(input)}" required>
    <button class="button side-cta" type="submit">Apply change ${icon('arrow')}</button>
    <p id="editError" role="alert"></p></form>
    ${state.edits.has(id) ? `<button class="subtle" data-action="restore" data-id="${id}">Restore ${esc(m.short(id, table.values[id]!))}</button>` : ''}
    ${family ? ruleButton(family) : ''}`;
}

function impact(m: Model, origin: number) {
  const { state, table } = m;
  const changes = [...state.changed].filter(k => !state.edits.has(k) && !state.blocked.has(k) && !state.errors.has(k));
  const last = changes.at(-1);
  return `<div class="panel-label">${icon('tick')} What changed</div>
    <h2>${changes.length ? plur(changes.length, 'result') + ' updated.' : state.blocked.size ? 'A choice is needed.' : 'No results changed.'}</h2>
    <p>${esc(m.heading(origin))} in ${esc(m.row(origin))} · ${esc(m.short(origin, table.values[origin]!))} → ${esc(m.short(origin, state.values[origin]!))}</p>
    ${last != null ? `<button data-action="cell" data-id="${last}" class="result-card">
      <span>${esc(m.heading(last))} · ${esc(m.row(last))} ${icon('next')}</span>
      <strong>${esc(m.short(last, state.values[last]!))}</strong>
      ${table.values[last] == null ? '<span>Originally blank</span>' : `<span>From ${esc(m.short(last, table.values[last]!))} · ${state.values[last]! >= table.values[last]! ? '+' : ''}${esc(m.short(last, state.values[last]! - table.values[last]!))}</span>`}
    </button>` : ''}
    ${state.blocked.size ? `<p>${plur(state.blocked.size, 'cell')} waiting for a rule.</p>` : ''}
    ${state.errors.size ? `<p>${plur(state.errors.size, 'cell')} undefined. Check the changed inputs.</p>` : ''}
    ${state.pending.length ? '<button class="button side-cta" data-action="pending">Review open questions</button>' : ''}
    <button class="subtle" data-action="cell" data-id="${origin}">Edit ${m.addr(origin)} again</button>
    <button class="subtle" data-action="undo">Undo change</button>`;
}

export function renderPanel(m: Model): string {
  if (m.view === 'source') return `<div class="panel-label">${icon('source')} Original</div>
    <h2>Your starting point.</h2><p>${m.input.image ? 'The original image stays on your device. The Source sheet in Excel contains the table you approved.' : 'Changes in the model leave these observations untouched.'}</p>
    ${m.input.note ? `<p>${esc(m.input.note)}</p>` : ''}
    <button class="button side-cta" data-action="model">Return to model ${icon('arrow')}</button>
    <button class="subtle" data-action="firstRun">${icon('download')} First-pass counts</button>
    <button class="subtle" data-action="correct">Correct the table</button>`;
  const p = m.panel;
  switch (p.type) {
    case 'intro': return introduction(m);
    case 'rule': return reviewPanel(m, p.family, p.question);
    case 'cell': return inspect(m, p.id);
    case 'impact': return impact(m, p.origin);
    case 'exception': {
      const expected = m.expect(p.family, p.id);
      const link = p.family.reconciliation;
      const missing = m.table.values[p.id] == null;
      const description = missing ? 'blank' : esc(m.text(p.id));
      const where = esc(p.family.axis === 'column' ? m.row(p.id) : m.heading(p.id));
      if (link && expected != null) {
        const total = m.table.values[link.total]!;
        const formula = esc(m.recipe(p.family, 0, p.id));
        const changed = m.state.edits.size > 0;
        return `<div class="panel-label">${icon('warn')} Check ${m.addr(p.id)}</div>
          <h2>Two checks agree.</h2>
          <p>${esc(p.family.name)} for ${where} is ${description}. Both checks on the source point to ${esc(m.short(p.id,link.predicted))}.</p>
          <div class="evidence">
            <small>Same rule as ${p.family.matches.length} other ${p.family.axis === 'column' ? 'rows' : 'columns'}</small>
            <div><code>${formula}</code><b>${esc(m.short(p.id,link.predicted))}</b></div>
            <small>${m.addr(link.total)} less the other line items</small>
            <div><code>${esc(m.short(link.total,total))} − ${esc(m.short(link.total,total - link.residual))}</code><b>${esc(m.short(p.id,link.residual))}</b></div>
          </div>
          <p>${changed ? `With edits, ${m.addr(p.id)} would be ${esc(m.short(p.id,expected))}. ` : ''}Approve to restore this line and its total, or keep the source as written.</p>
          <button class="button side-cta" data-action="repair" data-id="${p.id}">Restore ${m.addr(p.id)} and ${m.addr(link.total)} ${icon('arrow')}</button>
          <button class="subtle" data-action="keep" data-id="${p.id}">Keep the ${missing ? 'blank' : 'observed value'}</button>`;
      }
      return `<div class="panel-label">${icon('warn')} Check ${m.addr(p.id)}</div><h2>One value stands out.</h2>
        <p>${esc(p.family.name)} in ${where} is ${description}. ${p.family.matches.length} other cells follow this rule.</p>
        ${expected != null ? `<div class="formula-text"><code>${esc(m.recipe(p.family, selected(p.family, m.decisions) as number, p.id))}</code><b>${esc(m.text(p.id, expected))}</b></div>
        <p>This could be a valid exception. It stays fixed unless you approve a change.</p>
        <button class="button side-cta" data-action="repair" data-id="${p.id}">Use formula at ${m.addr(p.id)}</button>` : ruleButton(p.family)}
        <button class="subtle" data-action="keep" data-id="${p.id}">Keep observed value</button>`;
    }
    case 'preview': {
      const { question: q, family: f, index } = p;
      return `<div class="panel-label">${icon('tick')} Operator assertion</div>
        <h2>${plur(f.matches.length, 'cell')} now ${f.matches.length === 1 ? 'uses' : 'use'} your rule.</h2>
        <div class="formula-text"><code>${esc(m.recipe(f, index, q.target))}</code><b>${esc(m.describe(f, index, q.target))}</b></div>
        <p>Excel will keep the alternatives. Try ${esc(m.short(q.input, q.after))} for ${esc(m.heading(q.input))} to see the effect.</p>
        <button class="button side-cta" data-action="try">Try ${esc(m.short(q.input, q.before))} → ${esc(m.short(q.input, q.after))} ${icon('arrow')}</button>
        ${ruleButton(f, 'Choose a different rule')}`;
    }
  }
}
