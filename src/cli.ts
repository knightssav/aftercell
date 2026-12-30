#!/usr/bin/env node
import { readFile, stat, open, rename, unlink } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { answer, address, checkSnapshot, compare, excel, formulaAt, infer, indexOfCell, LIMITS, parseDelimited, parseNumber,
  probe, readWorkbook, scoreWorkbook, selected, simulate, writeComparison, writeWorkbook } from './index.js';
import type { Choice, Decisions, Family, Plan, Probe } from './index.js';

const help = `Aftercell · rebuild spreadsheets from the numbers you still have

  aftercell inspect INPUT [--json]
  aftercell compare INPUT [--group ID] [--value NUMBER] [--out BOTH.xlsx] [--force] [--json]
  aftercell verify INPUT --against SECOND [decisions] [--json]
  aftercell score ORIGINAL.xlsx [decisions] [--json | --counts-only]
  aftercell build INPUT --out MODEL.xlsx [decisions] [--force] [--json]

INPUT is UTF-8 CSV, TSV, TXT or a saved XLSX worksheet. Use - for delimited stdin.
For images, open the offline HTML app. --sheet N selects an XLSX tab, starting at 1.

Decisions (repeat as needed)
  --choose ID=1          Use the numbered formula shown by inspect, starting at 1
  --choose ID=values     Leave that group as fixed values
  --answer ID=NUMBER    Select the unique formula predicting that probe result
  --set C2=60           Change an input after answering the questions
  --repair D5           Apply an exceptional formula and its corroborating sum if present
  --keep-others         Explicitly freeze every remaining undecided group

Examples
  aftercell inspect examples/box-office.csv
  aftercell compare examples/box-office.csv --value 75
  aftercell verify examples/box-office.csv --against examples/box-office-next.csv
  aftercell score examples/two-contracts.xlsx --sheet 2 --choose col-E-2=1
  aftercell build examples/box-office.csv --answer col-E-2=960 --set C2=60 --out show.xlsx

Answers refer to the automatically proposed edit shown by inspect. The compare
command previews a different test value without changing that proposal. With --out,
compare exports all alternatives in one Excel file. Edit Compare!B3 to test
them. Resolve any other open groups in the app first. Existing outputs
require --force. Review all formulas before use.

Score reconstructs from saved values, then independently tests the original
arithmetic on local edits. --json includes original formulas and counterexamples.
--counts-only emits just aggregate numbers and the test mode.`;

function number(s: string): number {
  const n = parseNumber(s);
  if (!n) throw new Error('Expected a number with a decimal point or a percent sign if needed.');
  return n.value;
}
function assignment(text: string): [string, string] {
  const match = /^([^=]+)=(.+)$/.exec(text);
  if (!match) throw new Error('Use an assignment such as C2=60 or col-E-2=1.');
  return [match[1], match[2]];
}

async function bytesAt(path: string) {
  let bytes: Buffer;
  if (path === '-') {
    const chunks: Buffer[] = [];
    let n = 0;
    for await (const buf of process.stdin) {
      n += buf.byteLength;
      if (n > LIMITS.bytes) throw new Error('Input exceeds 12 MB.');
      chunks.push(buf);
    }
    bytes = Buffer.concat(chunks);
  } else {
    const file = await stat(path);
    if (!file.isFile() || file.size > LIMITS.bytes) throw new Error('Use a regular file up to 12 MB.');
    bytes = await readFile(path);
  }
  return bytes;
}

async function load(path: string, sheet?: string, source?: Buffer) {
  const bytes = source ?? await bytesAt(path);
  const ext = extname(path).toLowerCase();
  const index = sheet ? Number(sheet) - 1 : 0;
  if (!Number.isSafeInteger(index) || index < 0) throw new Error('--sheet starts at 1.');
  if (ext === '.xlsx') {
    const x = readWorkbook(bytes, index);
    if (x.missing) console.error(`Warning: ${x.missing} cells lack saved results and were omitted.`);
    if (x.errors) console.error(`Warning: ${x.errors} cached spreadsheet errors remain as text.`);
    return x.grid;
  }
  if (sheet != null) throw new Error('--sheet is only available for XLSX files.');
  if (!['', '.txt', '.tsv', '.csv'].includes(ext)) throw new Error('Use CSV, TSV, TXT or XLSX. The HTML app reads images.');
  return parseDelimited(new TextDecoder('utf-8', { fatal: true }).decode(bytes), ext === '.tsv' ? '\t' : undefined);
}

/** Never truncate a source file. Write a temporary sibling when replacing existing output. */
async function emit(path: string, data: Uint8Array, force: boolean) {
  const temp = force ? join(dirname(path), '.' + basename(path) + '.' + randomUUID() + '.tmp') : path;
  const file = await open(temp, 'wx', 0o600);
  try {
    try { await file.writeFile(data); }
    finally { await file.close(); }
    if (force) await rename(temp, path);
  } catch (err) {
    await unlink(temp).catch(() => {});
    throw err;
  }
}

function details(plan: Plan, decisions: Decisions) {
  const state = simulate(plan, decisions);
  const { width, height } = plan.table;
  const addr = (id: number) => address(id, width);
  const families = plan.families.map(f => {
    const pick = selected(f, decisions);
    const q = pick == null ? probe(plan, f, decisions, state) : null;
    const link = f.reconciliation;
    return {
      id: f.id, name: f.name, axis: f.axis, matches: f.matches.map(addr),
      exceptions: f.exceptions.map(addr), review: f.review, blocks: f.blocks, truncated: f.truncated,
      selected: typeof pick === 'number' ? pick + 1 : pick ?? null,
      automatic: decisions.choices?.[f.id] == null && pick === 0,
      rules: f.rules.map((_, i) => ({ option: i + 1, formula: formulaAt(plan, f, i, q?.target) })),
      question: q ? { input: addr(q.input), from: q.before, to: q.after, target: addr(q.target),
        results: q.outputs, separatedPairs: q.separated } : null,
      reconciliation: link ? { cell: addr(link.exception), total: addr(link.total),
        predicted: link.predicted, residual: link.residual } : null,
    };
  });
  return { schema: 'aftercell/1', rows: height, columns: width, formulas: state.formulas.size,
    pending: state.pending.length, withheld: plan.withheld, decisions: { ...decisions,
      choices: Object.fromEntries(Object.entries(decisions.choices ?? {}).map(([id,pick]) =>
        [id, typeof pick === 'number' ? pick + 1 : pick])) }, families, errors: [...state.errors].map(addr),
    blocked: [...state.blocked].map(addr), changed: [...state.changed].map(k => ({ cell: addr(k),
      original: plan.table.values[k], value: state.values[k],
      formula: state.formulas.has(k) ? excel(state.formulas.get(k)!, width) : null })) };
}

function showReport(report: ReturnType<typeof details>, asJson: boolean) {
  if (asJson) { console.log(JSON.stringify(report, null, 2)); return; }
  console.log(`${report.rows} × ${report.columns}  ·  ${report.formulas} formulas  ·  ${report.pending} open group${report.pending === 1 ? '' : 's'}  ·  ${report.withheld} withheld`);
  for (const f of report.families) {
    const choice = f.automatic ? 'inferred' : f.selected == null ? 'review' : 'selected ' + f.selected;
    const label = f.name.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
    console.log(`\n${f.id}  ${label}  (${f.matches.length} ${f.matches.length === 1 ? 'match' : 'matches'}, ${choice})`);
    const q = f.question;
    if (q) console.log(`  Change ${q.input} from ${q.from} to ${q.to}. What should ${q.target} be?`);
    for (const rule of f.rules) console.log(`  ${rule.option}. ${rule.formula}${q ? '  →  ' + q.results[rule.option - 1] : ''}`);
    if (f.exceptions.length) console.log('  Exceptions  ' + f.exceptions.join(', '));
    const link = f.reconciliation;
    if (link) console.log(`  ${link.cell}  The repeated rule and the residual from ${link.total} agree on ${link.predicted}.`);
  }
  if (report.changed.length) console.log('\nChanged', report.changed.length, 'cells.');
  if (report.blocked.length) console.log('Blocked', report.blocked.join(', '));
  if (report.errors.length) console.log('Undefined', report.errors.join(', '));
}

function showContrast(plan: Plan, family: Family, q: Probe, raw?: string, asJson = false, output?: string) {
  const value = raw == null ? q.after : number(raw);
  const result = compare(plan, family, q, {}, value);
  const addr = (id: number) => address(id, plan.table.width);
  const report = { output, group: family.id, input: addr(q.input), before: q.before, after: value, target: addr(q.target),
    rules: family.rules.map((_,i) => formulaAt(plan, family, i, q.target)),
    results: result.outcomes.map(r => ({...r, cell: addr(r.cell)})),
    highlight: result.highlight ? addr(result.highlight.cell) : null,
    unresolved: result.unresolved, undefined: result.undefined };
  if (asJson) { console.log(JSON.stringify(report, null, 2)); return; }
  console.log(`${report.group}  ·  ${report.input}   ${q.before} → ${value}`);
  console.log(['Cell', 'Now', ...report.rules, 'Spread'].join('\t'));
  for (const row of report.results) console.log([row.cell, row.before, ...row.values, row.spread].map(n => n ?? '—').join('\t'));
  if (output) console.log('Saved comparison to ' + output + '. Edit Compare!B3 to test every rule.');
  if (result.unresolved || result.undefined) console.log('A dash means unresolved or undefined.');
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    help: { type: 'boolean', short: 'h' }, json: { type: 'boolean' }, sheet: { type: 'string' },
    out: { type: 'string', short: 'o' }, force: { type: 'boolean' }, group: { type: 'string' },
    'counts-only': {type:'boolean'}, against: { type: 'string' }, value: { type: 'string' }, choose: { type: 'string', multiple: true },
    answer: { type: 'string', multiple: true }, repair: { type: 'string', multiple: true },
    set: { type: 'string', multiple: true }, 'keep-others': { type: 'boolean' },
  } });
  if (values.help || !process.argv.slice(2).length) { console.log(help); return; }
  const [cmd, input] = positionals;
  if (positionals.length !== 2 || !['inspect', 'compare', 'verify', 'build', 'score'].includes(cmd))
    throw new Error('Run aftercell --help for usage.');
  if (!['build','compare'].includes(cmd) && (values.out || values.force))
    throw new Error('Only compare and build accept --out and --force.');
  if (cmd === 'build' || values.out != null || values.force) {
    if (!values.out || extname(values.out).toLowerCase() !== '.xlsx') throw new Error('Specify --out file.xlsx.');
    if (resolve(input) === resolve(values.out)) throw new Error('Use an output distinct from the input.');
  }
  if (cmd !== 'compare' && (values.group || values.value)) throw new Error('Only compare accepts --group and --value.');
  if ((cmd === 'verify') !== !!values.against) throw new Error('Use verify INPUT --against SECOND to test a second table.');
  if (cmd === 'verify' && values.set) throw new Error('Omit --set when verifying a second table.');
  if (cmd === 'verify' && input === '-' && values.against === '-') throw new Error('Only one file can use stdin.');
  if (values['counts-only'] && (cmd !== 'score' || values.json))
    throw new Error('Use --counts-only with score and without --json.');
  if (cmd === 'score' && (extname(input).toLowerCase() !== '.xlsx' || values.set))
    throw new Error('Use score with an XLSX file and omit --set.');
  const original = cmd === 'score' ? await bytesAt(input) : undefined;
  const plan = infer(await load(input, values.sheet, original));
  const byId = new Map(plan.families.map(f => [f.id, f]));
  if (cmd === 'compare') {
    if (values.choose || values.answer || values.repair || values.set || values['keep-others'])
      throw new Error('Use compare with the initial values. Use inspect to preview decisions.');
    const state = simulate(plan);
    for (const f of values.group ? [byId.get(values.group)] : state.pending) {
      if (!f) throw new Error('Unknown group.');
      const q = probe(plan, f, {}, state);
      if (q) {
        if (values.out) await emit(values.out,
          writeComparison(plan, f, {}, values.value == null ? q.after : number(values.value)), !!values.force);
        return showContrast(plan, f, q, values.value, values.json, values.out);
      }
    }
    throw new Error('No separating edit found. Use inspect to see the rules.');
  }
  const choices: Record<string, Choice> = Object.create(null);
  const edits: Record<string, number> = Object.create(null);
  for (const item of values.choose ?? []) {
    const [id, pick] = assignment(item);
    if (choices[id] != null || !byId.has(id)) throw new Error('Duplicate or unknown group.');
    choices[id] = pick === 'values' ? pick : Number(pick) - 1;
  }
  for (const item of values.answer ?? []) {
    const [id, expected] = assignment(item);
    const family = byId.get(id);
    if (choices[id] != null || !family) throw new Error('Duplicate or unknown group.');
    const q = probe(plan, family, { choices });
    const choice = q ? answer(q, number(expected)) : undefined;
    if (choice == null) throw new Error('This answer does not select exactly one candidate. Inspect the group or choose manually.');
    choices[id] = choice;
  }
  if (values['keep-others']) for (const f of simulate(plan, { choices }).pending) choices[f.id] = 'values';
  for (const item of values.set ?? []) {
    const [cell, raw] = assignment(item);
    const key = address(indexOfCell(cell, plan.table.width, plan.table.height), plan.table.width);
    if (edits[key] != null) throw new Error('Duplicate edit.');
    edits[key] = number(raw);
  }
  const decisions: Decisions = { choices, edits, repair: values.repair };
  if (cmd === 'score') {
    const score = scoreWorkbook(original!, Number(values.sheet ?? 1) - 1, decisions);
    const { counts:c } = score;
    const mode = Object.keys(choices).length || values.repair?.length ? 'assisted' : 'automatic';
    if (values['counts-only']) console.log(JSON.stringify({schema:score.schema, mode, counts:c},null,2));
    else if (values.json) console.log(JSON.stringify({...score,mode},null,2));
    else {
      console.log(`${mode} · ${c.passed} passed / ${c.attempts} proposed · ${c.original} original numeric formulas`);
      console.log(`${c.checks} local edit tests · ${c.on_constant} on fixed cells · ${c.edit_miss} edit misses · ${c.unverified+c.uninformative} unverified`);
      if (c.missing || c.nonnumeric || c.cache_mismatch)
        console.log(`${c.missing} uncached · ${c.nonnumeric} non-numeric · ${c.cache_mismatch} starting value mismatches`);
      if (c.budgetExceeded) console.log('Test limit reached. Remaining formula comparisons counted as unverified.');
      for (const r of score.cells.filter(r=>r.witness).slice(0,5)) {
        const w = r.witness!;
        const short = (n:number) => Number(n.toPrecision(12));
        console.log(r.cell, w.edits.slice(0,3).map(e=>e.cell+' '+short(e.before)+' → '+short(e.after)).join(', '),
          w.edits.length > 3 ? '…' : '', 'original', short(w.original), 'model', short(w.proposed));
      }
    }
    return;
  }
  if (cmd === 'verify') {
    const second = values.against!;
    const other = await load(second, extname(second).toLowerCase() === '.xlsx' ? values.sheet : undefined);
    const test = checkSnapshot(plan, other, decisions);
    const addr = (cell: number) => address(cell, plan.table.width);
    const groups = test.groups.map(r => ({ ...r, surviving: r.surviving.map(i => i+1),
      suggestion: r.suggestion == null ? null : r.suggestion+1,
      witness: r.witness && {...r.witness, cell:addr(r.witness.cell)} }));
    const { replay } = test;
    const mismatches = replay.mismatches.map(m => ({...m, cell:addr(m.cell)}));
    if (values.json) console.log(JSON.stringify({ schema:'aftercell/verify/1', changedCells:test.changedCells,
      groups, replay:{...replay,mismatches} },null,2));
    else {
      console.log(`${test.changedCells} changed cells. ${replay.inputs} inputs, ${replay.passed}/${replay.tested} active results matched, ${replay.blocked} blocked.`);
      for (const g of groups) console.log(`${g.id}  ${g.status}  (${g.checked} tested)${g.suggestion ? '  rule ' + g.suggestion : ''}`);
      for (const row of mismatches.slice(0,10)) console.log(row.cell, 'model', row.predicted, 'observed', row.observed);
    }
    return;
  }
  const report = details(plan, decisions);
  if (cmd === 'build') {
    const path = values.out!;
    await emit(path, writeWorkbook(plan, decisions), !!values.force);
    if (values.json) console.log(JSON.stringify({ ...report, output: path }, null, 2));
    else {
      const inferred = report.families.filter(f => f.automatic).reduce((n,f) => n + f.matches.length, 0);
      console.log(`Saved ${report.formulas} formulas to ${path}, including ${inferred} inferred formulas. Check the Review sheet before use.`);
    }
  } else showReport(report, !!values.json);
}

main().catch(err => {
  console.error('Aftercell: ' + (err?.code === 'EEXIST' ? 'Output exists. Use another name or --force.' :
    String(err?.message ?? err).replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')));
  process.exitCode = 1;
});
