import type { ReadingCheck } from '../core/index.js';
import { crossCheck, infer, LIMITS, address, columnLabel, parseNumber } from '../core/index.js';
import { parseDelimited } from '../io/delimited.js';
import { readWorkbook } from '../io/read.js';
import type { Imported } from '../io/read.js';
import { inspectImage } from './image.js';
import type { Input } from './model.js';
import { errorDialog, esc, get, icon, modal, show } from './ui.js';

const hint = 'Crop closely around one straight table. Use a clear image with separate rows and columns.';
const end = (title: string, action: string) => `<div class="dialog-actions">
  <button class="button light" data-action="close">Cancel</button>
  <button class="button primary" data-action="${action}">${title} ${icon('arrow')}</button></div>`;

export class Importer {
  controller?: AbortController;
  draft?: Input;
  workbook?: { bytes: Uint8Array; parsed: Imported; name: string };
  private previewUrl?: string;
  private checks: ReadingCheck[] = [];
  constructor(private load: (input: Input) => void) {
    modal.addEventListener('close', () => { if (!modal.open) this.release(); });
  }
  private release() {
    this.controller?.abort();
    this.controller = undefined;
    this.checks = [];
    this.workbook = undefined;
    this.draft = undefined;
    if (this.previewUrl) URL.revokeObjectURL(this.previewUrl);
    this.previewUrl = undefined;
  }
  paste(data = '') {
    this.release();
    show('Paste a table', `<p>Copy cells from your spreadsheet, or paste comma-separated text. Use a period for decimals.</p>
      <textarea id="pasteArea" spellcheck="false" autocomplete="off" placeholder="Item,Units,Price,Amount&#10;Linen,14,24,336&#10;Felt,7,18,126&#10;Silk,4,72,288" aria-label="Table data">${esc(data)}</textarea>
      <p class="small" id="pasteHint">Works best with headers and three or more varied rows. You can also paste a screenshot.</p>
      ${end('Rebuild table', 'ingest') }`, 'paste-modal');
    get('pasteArea').focus();
  }
  confirmPaste() {
    const data = get<HTMLTextAreaElement>('pasteArea').value;
    try {
      const grid = parseDelimited(data);
      if (grid.every(r => r.length < 2)) throw new Error('Paste two or more columns separated by tabs, commas or semicolons.');
      this.load({ name: 'Pasted table', grid });
    } catch (error) {
      get('pasteHint').textContent = error instanceof Error ? error.message : 'Check the table.';
      get('pasteHint').className = 'problem';
    }
  }
  async file(file: File) {
    this.release();
    const ctrl = this.controller = new AbortController();
    try {
      if (file.size > LIMITS.bytes) throw new Error('Choose a file under 12 MB.');
      if (/\.(png|jpg|jpeg|webp)$/i.test(file.name) || /image\/(png|jpeg|webp)/i.test(file.type)) {
        show('Reading the image', `<p>Finding cells and reading text on your device.</p>
          <progress id="progress" value="0" max="100"></progress><p class="small" id="progressText">Starting the offline reader…</p>
          <div class="dialog-actions"><button class="button light" data-action="close">Cancel</button></div>`);
        const scan = await inspectImage(file, fraction => {
          if (!get('progress') || ctrl.signal.aborted) return;
          get<HTMLProgressElement>('progress').value = 100 * fraction;
          get('progressText').textContent = 'Reading cells · ' + Math.floor(100 * fraction) + '%';
        }, ctrl.signal);
        if (ctrl.signal.aborted) return;
        this.previewUrl = URL.createObjectURL(file);
        this.review({ name: file.name, image: this.previewUrl, scan, grid: scan.readings.map(row => row.map(cell => cell.text)) });
      } else if (/\.xlsx$/i.test(file.name)) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (ctrl.signal.aborted) return;
        this.workbook = { bytes, parsed: readWorkbook(bytes), name: file.name };
        this.chooseSheet(0);
      } else if (/\.(csv|tsv|txt)$/i.test(file.name) || file.type === 'text/plain' || file.type === 'text/csv') {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
        if (ctrl.signal.aborted) return;
        this.load({ name: file.name, grid: parseDelimited(text, /\.tsv$/i.test(file.name) ? '\t' : undefined) });
      } else throw new Error('Use PNG, JPG, WebP, CSV, TSV, TXT or XLSX. For a PDF, take a screenshot of one table.');
    } catch (error) {
      if (!ctrl.signal.aborted) errorDialog(error);
    }
  }
  chooseSheet(index: number) {
    const book = this.workbook!;
    const p = index === book.parsed.sheetIndex ? book.parsed : readWorkbook(book.bytes, index);
    book.parsed = p;
    const name = p.sheetNames[p.sheetIndex];
    const table = p.grid.slice(0, 7).map(row => `<tr>${row.slice(0, 12).map(v => `<td>${esc(v)}</td>`).join('')}</tr>`).join('');
    show('Choose a worksheet', `<p>The model uses only the saved values on one sheet. Styles, links and macros are skipped. Dates may appear as serial numbers.</p>
      <label class="field-label" for="sheetChoice">Worksheet</label>
      <select id="sheetChoice">${p.sheetNames.map((n, i) => `<option value="${i}" ${index === i ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
      <p class="small">${esc(name)} · ${p.grid.length} rows · ${p.grid[0]?.length || 0} columns · ${p.cached} saved formula results</p>
      ${p.missing ? `<p class="problem">${p.missing} formulas have no saved results. Recalculate and save your original file first, or continue with those cells blank.</p>` : ''}
      ${p.errors ? `<p class="problem">${p.errors} saved spreadsheet errors will stay as text.</p>` : ''}
      <div class="preview-grid"><table class="mini">${table}</table></div>
      <p class="small">After rebuilding, select <b>Test recovery</b> to check the inferred rules against the original formulas on this device.</p>
      ${p.grid.length ? end('Use this sheet', 'useSheet') : '<p>This worksheet is empty.</p>'}`, 'paste-modal');
  }
  useSheet() {
    const { name, bytes, parsed: p } = this.workbook!;
    this.load({ name: name + ' · ' + p.sheetNames[p.sheetIndex], grid: p.grid, quiz:{ bytes, index:p.sheetIndex },
      note: `Imported saved values from one sheet. ${p.missing} formulas lacked a saved result.` });
  }
  review(draft: Input) {
    const { grid, scan, image } = draft;
    this.draft = draft;
    const w = Math.max(...grid.map(row => row.length));
    if (grid.length * w > 1500) {
      const string = grid.map(row => row.map(v => '"' + String(v ?? '').replace(/"/g, '""') + '"').join('\t')).join('\n');
      this.paste(string);
      return;
    }
    const uncertain = new Set<number>();
    const numeric = Array.from({ length: w }, (_, c) =>
      grid.slice(1).filter(row => parseNumber(row[c])).length > (grid.length - 1) / 2);
    if (scan) for (let r = 0; r < grid.length; r++) for (let c = 0; c < w; c++) {
      const reading = scan.readings[r][c];
      if (reading.small || reading.confidence < 72 || reading.alternate != null || (r > 0 && numeric[c] && reading.text && !parseNumber(reading.text)))
        uncertain.add(r * w + c);
    }
    if (grid.length && w) {
      const alternatives = Object.fromEntries((scan?.readings.flat() ?? []).flatMap((item, id) =>
        item.alternate != null ? [[address(id, w), item.alternate]] : []));
      this.checks = crossCheck(grid, alternatives);
      const inspection = infer(grid);
      for (const f of inspection.families) for (const id of f.exceptions) uncertain.add(id);
    }
    const header = Array.from({ length: w }, (_, c) => `<th>${columnLabel(c)}</th>`).join('');
    const gridHTML = grid.map((row, r) => `<tr><th>${r + 1}</th>${Array.from({ length: w }, (_, c) => {
      const id = r * w + c, reading = scan?.readings[r]?.[c];
      const alt = reading?.alternate ? ' · Alternative ' + reading.alternate : '';
      return `<td><input size="9" data-draft="${id}" aria-label="${address(id, w)}" value="${esc(row[c])}" autocomplete="off" spellcheck="false"
        class="${uncertain.has(id) ? 'doubt' : ''}" title="${esc(address(id, w) + alt)}"></td>`;
    }).join('')}</tr>`).join('');
    show(scan ? 'Check the reading' : 'Edit source table', `
      <p>${scan ? 'Compare the text to the image. Select a cell to see where it came from. Even unmarked cells can be wrong.' :
        'Correct the starting values, then rebuild to clear prior choices and what-if edits.'}</p>
      ${image ? `<div class="scan-original"><div class="scan-stage"><img src="${esc(image)}" alt="Source table" id="scan-original"><div id="boxMark" hidden></div></div></div>` : ''}
      <div class="review-meta"><span>${grid.length} rows × ${w} columns</span>
        ${uncertain.size ? `<button class="review-flag" data-action="doubt">${icon('warn')}Check ${uncertain.size} ${uncertain.size === 1 ? 'cell' : 'cells'} ${icon('next')}</button>` : ''}
        ${this.checks.length ? `<button class="review-flag" data-action="crossCheck">${icon('fx')} ${this.checks.length} possible ${this.checks.length === 1 ? 'correction' : 'corrections'} ${icon('next')}</button>` : ''}
        <span id="reviewDetail" aria-live="polite"></span></div>
      <div id="reviewCheck" aria-live="polite" hidden></div>
      <div class="preview-grid"><table class="mini" id="reviewGrid"><thead><tr><th></th>${header}</tr></thead><tbody>${gridHTML}</tbody></table></div>
      <div class="dialog-actions wrap"><span class="small">${scan ? 'If rows are merged, crop a clearer image or paste data.' : 'Changes apply to this model only.'}</span>
      <button class="button light" data-action="close">Cancel</button>
      <button class="button primary" data-action="approve">Rebuild table ${icon('arrow')}</button></div>`, 'review-modal');
  }
  nextCheck(n: number) {
    if (!this.checks.length || !this.draft?.scan) return;
    const w = this.draft.scan.readings[0].length;
    const check = this.checks[n % this.checks.length];
    const target = Array.from(modal.querySelectorAll<HTMLInputElement>('[data-draft]'))
      .find(input => address(Number(input.dataset.draft), w) === check.cell);
    if (target) { target.focus(); target.select(); }
  }
  alternate(id: number) {
    if (!this.draft?.scan) return;
    const item = this.draft.scan.readings.flat()[id];
    const input = modal.querySelector<HTMLInputElement>(`[data-draft="${id}"]`);
    if (!input || !item?.alternate) return;
    input.value = input.value === item.alternate ? item.text : item.alternate;
    input.focus();
    this.mark(id);
  }
  mark(id: number) {
    if (!this.draft?.scan) return;
    const { readings, width, height } = this.draft.scan;
    const w = readings[0].length;
    const item = readings[Math.floor(id / w)][id % w], b = item.box;
    const marker = get('boxMark');
    marker.hidden = !b;
    if (b) marker.style.cssText = `left:${100 * b.x / width}%;top:${100 * b.y / height}%;width:${100 * b.w / width}%;height:${100 * b.h / height}%`;
    const check = this.checks.find(entry => entry.cell === address(id, w));
    const detail = get('reviewCheck');
    detail.hidden = !item.alternate;
    const input = modal.querySelector<HTMLInputElement>(`[data-draft="${id}"]`);
    if (item.alternate) {
      const alt = input?.value === item.alternate ? item.text : item.alternate;
      const explanation = check
        ? `In the first scan, ${esc(check.alternate)} makes ${esc(check.target)} match <code>${esc(check.formula)}</code>, as in ${check.support} other ${check.axis === 'column' ? 'rows' : 'columns'}. Check the image.`
        : 'Two readings disagree. Check the image before changing this cell.';
      detail.innerHTML = `<span>${explanation}</span><button class="button light" data-action="alternate" data-id="${id}">Use ${esc(alt || 'blank')}</button>`;
    } else detail.replaceChildren();
    get('reviewDetail').textContent = `${address(id, w)} · ${b ? 'Read “' + item.text + '”' : 'No text detected'}${item.alternate ? ' · Also read “' + item.alternate + '”' : ''}`;
  }
  approve() {
    const draft = this.draft!, w = Math.max(...draft.grid.map(row => row.length));
    const values = modal.querySelectorAll<HTMLInputElement>('[data-draft]');
    const grid = draft.grid.map((row, r) => Array.from({ length: w }, (_, c) => {
      const next = values[r * w + c].value;
      return String(row[c] ?? '') === next ? row[c] ?? null : next;
    }));
    this.load({ ...draft, sample: undefined, quiz: undefined, grid });
    this.previewUrl = undefined;
  }
}
export { hint };
