import { strToU8, zipSync } from 'fflate';
import { address, display, LIMITS, near } from '../core/table.js';
import { evaluate, excel, instantiate } from '../core/expressions.js';
import { formulaAt, selected, simulate } from '../core/solve.js';
import type { Plan } from '../core/infer.js';
import type { Decisions, State } from '../core/solve.js';
import { checkSnapshot } from '../core/snapshot.js';
import type { Format, Grid, Raw } from '../core/table.js';

const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageRel = 'http://schemas.openxmlformats.org/package/2006/relationships';
const mainType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';


/** Never put imported strings in an Excel formula. Only our closed expression grammar emits <f>. */
function escape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
function literal(s: string): string {
  return escape(s.replace(/_x([a-fA-F0-9]{4})_/g, '_x005F_x$1_')
    .replace(/[\u0000-\u0008\u000B\u000C\u000D\u000E-\u001F\uFFFE\uFFFF]/g,
      ch => '_x' + ch.charCodeAt(0).toString(16).padStart(4, '0') + '_'));
}

type Appearance = 'plain' | 'header' | 'input' | 'calc' | 'changed' | 'flag' | 'total' | 'code';
const theme: Record<Appearance, [number, number]> = {
  plain: [0, 0], header: [1, 2], input: [2, 0], calc: [3, 3], changed: [4, 4],
  flag: [5, 5], total: [6, 6], code: [7, 0],
};

function pattern(fmt?: Format | null, value?: Raw): string {
  if (!fmt || !fmt.explicit || typeof value !== 'number') return 'General';
  // An integer-looking observation can become fractional under an edit.
  // General lets Excel adapt the display for unformatted quantities.
  if (fmt.style === 'number' && !fmt.places && !fmt.grouped) return 'General';
  const money = fmt.style === 'money' ? '"' + fmt.symbol + '"' : '';
  const scaled = fmt.style === 'percent' ? value * 100 : value;
  const digits = Number(scaled.toPrecision(13)).toFixed(8).replace(/0+$/, '').split('.')[1]?.length ?? 0;
  const places = Math.max(fmt.places, digits, fmt.style === 'number' ? 0 : 2);
  const decimals = places ? '.' + '0'.repeat(places) : '';
  const base = (fmt.grouped || money ? '#,##0' : '0') + decimals;
  return money + base + (fmt.style === 'percent' ? '%' : '');
}

export class Styles {
  private readonly formats = new Map<string, number>([['General', 0]]);
  private readonly styles = new Map<string, number>();
  private readonly specs: string[] = [];

  constructor() { this.get('plain'); }
  get(appearance: Appearance, fmt?: Format | null, value?: Raw): number {
    const code = pattern(fmt, value);
    const align = typeof value === 'number' ? 'right' : value == null ? 'general' : 'left';
    if (!this.formats.has(code)) this.formats.set(code, 163 + this.formats.size);
    const num = this.formats.get(code)!;
    const key = appearance + '/' + num + '/' + align;
    if (!this.styles.has(key)) {
      const [font, fill] = theme[appearance];
      this.styles.set(key, this.styles.size);
      this.specs.push('<xf numFmtId="' + num + '" fontId="' + font + '" fillId="' + fill +
        '" borderId="0" xfId="0" applyFill="1" applyFont="1" applyNumberFormat="1" applyAlignment="1">' +
        '<alignment horizontal="' + align + '" vertical="center" indent="1" /></xf>');
    }
    return this.styles.get(key)!;
  }
  serialize() {
    const formats = [...this.formats].slice(1).map(([s, id]) =>
      '<numFmt numFmtId="' + id + '" formatCode="' + escape(s) + '"/>').join('');
    const fonts = ['253641', 'FFFFFF', '275BC4', '09624D', '193682', '884608', '143B37', '384F63']
      .map((color, i) => '<font>' + ([1, 4, 6].includes(i) ? '<b/>' : '') +
        '<sz val="' + (i === 7 ? '10' : '11') + '"/><color rgb="FF' + color + '"/><name val="' +
        (i === 7 ? 'Consolas' : 'Calibri') + '"/></font>').join('');
    const fills = ['162E33', 'E3F5ED', 'DFEAFF', 'FFF0CD', 'CBEBDF'].map(c =>
      '<fill><patternFill patternType="solid"><fgColor rgb="FF' + c + '"/><bgColor indexed="64"/></patternFill></fill>').join('');
    return xml + '<styleSheet xmlns="' + ns + '"><numFmts count="' + (this.formats.size - 1) + '">' +
      formats + '</numFmts><fonts count="8">' + fonts + '</fonts><fills count="7">' +
      '<fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' + fills +
      '</fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="' + this.specs.length + '">' + this.specs.join('') + '</cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  }
}

export interface XCell {
  value: Raw;
  kind: Appearance;
  fmt?: Format | null;
  formula?: string;
}

function cellXml(cell: XCell, style: number, addr: string) {
  const attrs = ' r="' + addr + '" s="' + style + '"';
  if (cell.value == null || cell.value === '') return '<c' + attrs + '/>';
  if (typeof cell.value === 'string') {
    if (cell.value.length > LIMITS.text) throw new Error('Text too long for Excel at ' + addr + '.');
    return '<c' + attrs + ' t="inlineStr"><is><t xml:space="preserve">' +
      literal(cell.value) + '</t></is></c>';
  }
  if (!Number.isFinite(cell.value) || Math.abs(cell.value) > 9.99999999999999e307)
    throw new Error('A number at ' + addr + ' is outside the range Excel supports.');
  const formula = cell.formula ? '<f>' + escape(cell.formula.slice(1)) + '</f>' : '';
  return '<c' + attrs + '>' + formula + '<v>' + cell.value + '</v></c>';
}

export function sheetXml(rows: XCell[][], styles: Styles, review = false,
  options: { widths?: number[]; freeze?: number; emphasis?: number[]; color?: string; active?: string; assertions?: string[] } = {}) {
  const frozen = options.freeze ?? 1;
  const active = options.active ?? ('A' + (frozen + 1));
  const tab = options.color ? '<sheetPr><tabColor rgb="FF' + options.color + '"/></sheetPr>' : '';
  const w = rows[0].length, h = rows.length;
  const widths = options.widths ?? Array.from({ length: w }, (_, c) => {
    let width = 12;
    for (const row of rows.slice(0, 500)) {
      const val = row[c]?.value;
      if (val != null) width = Math.max(width, String(val).length + 5, typeof val === 'number' ? 16 : 0);
    }
    return Math.min(review ? 74 : 42, width);
  });
  const columns = widths.map((width, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) +
    '" width="' + width + '" customWidth="1"/>').join('');
  const data = rows.map((row, r) => '<row r="' + (r + 1) + '" ht="' + (r === 0 || options.emphasis?.includes(r + 1) ? 28 : 22) +
    '" customHeight="1">' + row.map((cell, c) => cellXml(cell, styles.get(cell.kind, cell.fmt, cell.value),
      address(r * w + c, w))).join('') + '</row>').join('');
  const area = 'A1:' + address(w * h - 1, w);
  return xml + '<worksheet xmlns="' + ns + '">' + tab + '<dimension ref="' + area +
    '"/><sheetViews><sheetView workbookViewId="0" showGridLines="1">' +
    '<pane ySplit="' + frozen + '" topLeftCell="A' + (frozen + 1) + '" activePane="bottomLeft" state="frozen"/>' +
    '<selection pane="bottomLeft" activeCell="' + active + '" sqref="' + active + '"/>' +
    '</sheetView></sheetViews><sheetFormatPr defaultRowHeight="22"/><cols>' + columns + '</cols>' +
    '<sheetData>' + data + '</sheetData>' + (review ? '<autoFilter ref="' + area + '"/>' : '') +
    liveTips(options.assertions) + '<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>';
}

export function dataRows(plan: Plan, state: State, original: boolean): XCell[][] {
  const { table } = plan, { width, height } = table;
  const exceptions = new Set(plan.families.flatMap(f => f.exceptions));
  return Array.from({ length: height }, (_, r) => Array.from({ length: width }, (_, c): XCell => {
    const id = r * width + c;
    const textStyle = r === 0 ? 'header' : 'plain';
    if (original || (table.values[id] == null && !state.repaired.has(id))) return { value: table.raw[id], kind: textStyle };
    const calc = state.formulas.get(id);
    const kind: Appearance = state.repaired.has(id) || exceptions.has(id) ? 'flag' : state.changed.has(id)
      ? 'changed' : state.owners.get(id)?.total || state.linkedTotals.has(id) ? 'total' : calc ? 'calc' : 'input';
    const field = state.owners.get(id);
    const fmt = table.formats[id] ?? (field ? table.formats[field.matches[0]] : null);
    return { value: state.values[id], kind, fmt,
      formula: calc ? excel(calc, width) : undefined };
  }));
}

export interface ExportNotes {
  /** Include check counts and verdicts, but never copy the second grid or its filename. */
  against?: Grid;
  /** First displayed image readings, only when an image was imported. */
  readings?: readonly { text: string; alternate?: string; flagged?: boolean }[];
}

export function reviewRows(plan: Plan, state: State, decisions: Decisions, notes: ExportNotes, comparing?: string): XCell[][] {
  const { table } = plan;
  const rows: XCell[][] = [];
  const add = (fields: Raw[]) => rows.push(fields.map((value, i) => ({
    value, kind: !rows.length ? 'header' : i === 5 || i === 7 ? 'code' : 'plain',
  })));
  add(['Cell', 'Field', 'Decision', 'Observed', 'At export', 'Formula text', 'Evidence', 'Other candidate formulas']);
  add([comparing ? 'Compare' : 'Live', 'Inferred model', 'Review before use', null, null,
    comparing ? 'Rule tabs share inputs. At export shows the starting model.' : 'Green cells contain formulas. Blue indicates inputs or changes.',
    'Values can support several models. Inference used values only.', 'Source holds the observations used for this run.']);
  if (Object.values(decisions.choices ?? {}).some(v=>typeof v === 'number')) {
    add(['Rules','Human decision','Operator assertion',null,null,
      'Selections reflect the operator’s stated rule.',
      'A match with observations cannot establish business intent.',
      comparing ? 'Other candidates appear below or on the Rule tabs.' : 'See Assertions for local comparisons.']);
  }
  for (const f of plan.families) {
    const choice = selected(f, decisions);
    const evidence = f.matches.length + ' matching, ' + f.exceptions.length + ' exceptions'
      + (f.blocks ? ', ' + f.blocks + ' supporting blocks' : '');
    const ex = new Set(f.exceptions);
    for (const id of [...f.matches, ...f.exceptions].sort((a, b) => a - b)) {
      const compared = f.id === comparing && !ex.has(id) && choice == null;
      const calc = compared ? undefined : state.formulas.get(id);
      const label = compared ? 'Rules compared' : state.repaired.has(id) ? 'Repair approved' : state.edits.has(id) ? 'Input edit' :
        ex.has(id) ? (state.kept.has(id) ? 'Exception accepted' : 'Exception untouched') : choice === 'values' ? 'Values kept' :
        decisions.choices?.[f.id] != null ? 'Operator assertion' : 'Inferred';
      const candidates = f.rules.map((_, index) => formulaAt(plan, f, index, id));
      add([address(id, table.width), f.name, label, table.raw[id], state.values[id],
        calc ? excel(calc, table.width) : '', evidence, candidates.filter(x => !calc || x !== excel(calc, table.width)).join(' or ')]);
    }
    const link = f.reconciliation;
    if (link) {
      const calc = state.formulas.get(link.total);
      const why = address(link.exception, table.width) + ' predicted ' + link.predicted +
        ', total less other items ' + Number(link.residual.toPrecision(12));
      add([address(link.total, table.width), 'Total', calc ? 'Sum restored' : 'Total unchanged',
        table.raw[link.total], state.values[link.total], calc ? excel(calc, table.width) : '', why, '']);
    }
  }
  if (notes.against) {
    const check = checkSnapshot(plan, notes.against, decisions);
    const { replay } = check;
    add(['Check', 'Second version', comparing ? 'Candidate tests' : 'Whole model', null, null, '',
      comparing ? 'Individual rules tested independently of trial edits.' :
        replay.passed + ' of ' + replay.tested + ' active results matched. ' + replay.blocked + ' blocked.',
      'The second table is omitted. Trial edits ignored.']);
    check.groups.forEach((result,i) => {
      const f = plan.families[i];
      const pick = selected(f, decisions);
      const status = { supported: 'One rule fits', multiple: 'Still open', fixed: 'Stayed fixed',
        conflict: 'No match', untested: 'No new test' }[result.status];
      const count = result.checked + ' tested, ' + result.changed + ' changed outputs';
      add([address(f.matches[0],table.width), f.name, status, null, null,
        result.suggestion == null ? '' : formulaAt(plan, f, result.suggestion),
        count, f.id === comparing ? 'See Rule tabs' : typeof pick === 'number' ?
          result.failures[pick] + ' group discrepancies' : 'Kept as values']);
    });
  }
  if (notes.readings) {
    if (notes.readings.length !== table.raw.length) throw new Error('Image and table dimensions differ.');
    notes.readings.forEach((reading,id) => {
      const approved = table.raw[id];
      const changed = reading.text !== String(approved ?? '');
      if (!changed && !reading.flagged && !reading.alternate) return;
      add([address(id, table.width), 'Image review', changed ? 'Reading edited' : 'Reading kept',
        reading.text, approved, '', 'Checks apply to the approved Source sheet', reading.alternate || '']);
    });
  }
  const documented = new Set(plan.families.flatMap(f => [...f.matches, ...f.exceptions]));
  for (const [id, val] of state.edits) {
    if (documented.has(id) || near(val, table.values[id]!)) continue;
    add([address(id, table.width), '', 'Input edit', table.raw[id], val, '', 'Changed from ' +
      display(table.values[id]!, table.formats[id]), '']);
  }
  if (plan.withheld) add(['', '', 'Replay check', null, null, '', plan.withheld + ' formulas withheld', '']);
  return rows;
}

/**
 * A match and an operator's decision are different evidence. Carry both the
 * rejected expression and a live, one-cell comparison outside the app. Only
 * closed grammar output is projected onto Live, never an imported string.
 */
function assertions(plan: Plan, state: State, decisions: Decisions) {
  const rows: XCell[][] = [], locations: string[] = [];
  const { table } = plan, w = table.width;
  const header = ['Live cell','Decision','Chosen formula','Other formula','Chosen now','Other now','Chosen − other','Scope'];
  rows.push(header.map(value => ({value, kind:'header'})));
  const text = (value: string): XCell => ({ value, kind:'plain' });
  for (const f of plan.families) {
    const selected = decisions.choices?.[f.id];
    if (typeof selected !== 'number') continue;
    const others = f.rules.map((_,i)=>i).filter(i=>i !== selected);
    for (const id of [...f.matches,...f.exceptions.filter(i => state.repaired.has(i))]) {
      const cell = address(id,w), fmt = table.formats[id] ?? table.formats[f.matches[0]];
      const chosen = formulaAt(plan,f,selected,id);
      locations.push(cell);
      for (const index of others.length ? others : [null]) {
        const n = rows.length+1;
        if (n > 1048576) throw new Error('Too many alternatives for one Excel sheet. Choose a smaller table.');
        const actual = state.values[id]!;
        const row: XCell[] = [text(cell), { value:'Operator assertion', kind:'flag' }, { value:chosen, kind:'code' }];
        if (index != null) {
          const other = instantiate(f.rules[index],id,f.axis,w);
          const formula = excel(other,w);
          // The sheet name on a range applies to both ends.
          const linked = formula.replace(/(?<![A-Za-z0-9_.$:])\$?[A-Z]{1,3}\$?[1-9]\d*(?![A-Za-z0-9_.(])/g,
            token => 'Live!' + token);
          const value = evaluate(other,state.values);
          row.push({value:formula,kind:'code'}, {value:actual,formula:'=Live!'+cell,kind:'calc',fmt});
          if (value != null) {
            row.push({value,formula:linked,kind:'plain',fmt},
              {value:actual-value,formula:'=E'+n+'-F'+n,kind:'total',fmt});
          } else row.push(text('Undefined'),text('Unavailable'));
        } else {
          row.push(text('No other rule found'), {value:actual,formula:'=Live!'+cell,kind:'calc',fmt},text(''),text(''));
        }
        row.push(text('At this cell only, using current Live inputs and dependencies.'));
        rows.push(row);
      }
    }
  }
  return { rows, locations };
}

function liveTips(locations?: string[]) {
  if (!locations?.length) return '';
  const groups: string[] = [];
  for (let i=0;i<locations.length;i+=500) {
    const cells = locations.slice(i,i+500).join(' ');
    groups.push('<dataValidation type="none" allowBlank="1" showInputMessage="1" showErrorMessage="0" ' +
      'promptTitle="Operator assertion" prompt="The operator chose this rule. See Assertions for alternatives and Review for evidence." sqref="' +
      cells + '"/>');
  }
  return '<dataValidations count="' + groups.length + '">' + groups.join('') + '</dataValidations>';
}

export function writeWorkbook(plan: Plan, decisions: Decisions = {}, notes: ExportNotes = {}): Uint8Array {
  const state = simulate(plan, decisions);
  if (state.pending.length) throw new Error('Review each question or explicitly keep the remaining values before export.');
  if (state.errors.size) throw new Error('Resolve undefined calculations before export.');
  const styles = new Styles();
  const log = assertions(plan,state,decisions);
  const sheets = ['Live','Source','Review'];
  const body = [sheetXml(dataRows(plan, state, false), styles, false, {assertions:log.locations}),
    sheetXml(dataRows(plan, state, true), styles),
    sheetXml(reviewRows(plan, state, decisions, notes), styles, true)];
  if (log.locations.length) {
    sheets.push('Assertions');
    body.push(sheetXml(log.rows,styles,true,{color:'C7790F'}));
  }
  return assemble(sheets, body, styles);
}

/** Internal writer. Sheet names are controlled by the exporter. */
export function assemble(sheets: string[], body: string[], styles: Styles): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const part = (path: string, text: string) => { files[path] = strToU8(text); };
  part('[Content_Types].xml', xml + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="' + mainType + 'sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="' + mainType + 'styles+xml"/>' +
    sheets.map((_, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="' +
      mainType + 'worksheet+xml"/>').join('') + '</Types>');
  part('_rels/.rels', xml + '<Relationships xmlns="' + packageRel +
    '"><Relationship Id="rId1" Type="' + rel + '/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  part('xl/workbook.xml', xml + '<workbook xmlns="' + ns + '" xmlns:r="' + rel +
    '"><bookViews><workbookView activeTab="0"/></bookViews><sheets>' + sheets.map((name, i) =>
    '<sheet name="' + name + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') +
    '</sheets><calcPr calcId="191029" fullCalcOnLoad="1" calcMode="auto"/></workbook>');
  part('xl/_rels/workbook.xml.rels', xml + '<Relationships xmlns="' + packageRel + '">' +
    sheets.map((_, i) => '<Relationship Id="rId' + (i + 1) + '" Type="' + rel +
      '/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') +
    '<Relationship Id="rId' + (sheets.length + 1) + '" Type="' + rel + '/styles" Target="styles.xml"/></Relationships>');
  part('xl/styles.xml', styles.serialize());
  body.forEach((s, i) => part('xl/worksheets/sheet' + (i + 1) + '.xml', s));
  return zipSync(files, { level: 6, mtime: new Date(2000, 0, 1) });
}
