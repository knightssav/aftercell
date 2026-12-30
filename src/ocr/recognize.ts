import { commonFormat, looksNumeric, vote, widen } from './vote.js';
import { parseNumber } from '../core/table.js';
import { isolate, segment } from './segment.js';
import type { Box, Raster } from './segment.js';

interface Engine {
  Init(path: string, lang: string, type: number): number;
  SetPageSegMode(mode: number): void;
  SetVariable(key: string, value: string): boolean;
  SetImage(ptr: number, width: number, height: number, depth: number, stride: number): void;
  SetSourceResolution(dpi: number): void;
  GetUTF8Text(): string;
  MeanTextConf(): number;
  End(): void;
}

export interface Tess {
  FS: { writeFile(file: string, data: Uint8Array): void };
  TessBaseAPI: new () => Engine;
  HEAPU8: Uint8Array;
  _malloc(bytes: number): number;
  _free(ptr: number): void;
  destroy(api: Engine): void;
}

export interface Reading {
  text: string;
  confidence: number;
  box: Box | null;
  alternate?: string;
  small?: boolean;
}
export interface Scan { readings: Reading[][]; unusual: number[]; width: number; height: number }

export function initEngine(core: Tess, language: Uint8Array) {
  core.FS.writeFile('/eng.traineddata', language);
  const api = new core.TessBaseAPI();
  if (api.Init('/', 'eng', 1) !== 0) throw new Error('Local OCR engine could not start.');
  api.SetVariable('user_defined_dpi', '240');
  api.SetVariable('classify_enable_learning', '0');
  const read = (bitmap: Raster, numeric = false, psm = 7) => {
    const ptr = core._malloc(bitmap.pixels.length);
    try {
      core.HEAPU8.set(bitmap.pixels, ptr);
      api.SetPageSegMode(psm);
      api.SetVariable('tessedit_char_whitelist', numeric ? '0123456789.,$£€¥+-()%/' : '');
      api.SetImage(ptr, bitmap.width, bitmap.height, 1, bitmap.width);
      api.SetSourceResolution(240);
      const text = api.GetUTF8Text().trim().replace(/\s+/g, ' ');
      return { text, confidence: api.MeanTextConf() };
    } finally { core._free(ptr); }
  };

  function scan(input: Raster, progress?: (ratio: number) => void, retry = true): Scan {
    const { boxes, raster, unusual } = segment(input);
    let done = 0;
    const readings = boxes.map(row => row.map((box): Reading => {
      progress?.(0.55 * ++done / (boxes.length * row.length));
      if (!box) return { text: '', confidence: 100, box: null };
      const first = read(isolate(raster, box));
      return { ...first, box };
    }));
    if (retry) {
      const columns = boxes[0].map((_, c) => readings.map(row => row[c]).filter(item => item.box));
      const queued = columns.map(col => {
        const numeric = col.filter(cell => looksNumeric(cell.text)).length >= Math.max(2, col.length * 0.48);
        return col.filter(cell => numeric && (looksNumeric(cell.text) || cell.text.length < 2)
          && (cell.box!.h <= 9 || cell.confidence < 78 || !parseNumber(cell.text)));
      });
      const total = queued.reduce((n, group) => n + group.length, 0);
      let count = 0;
      for (let c = 0; c < columns.length; c++) {
        const extra = new Map<Reading, ReturnType<typeof read>[]>();
        for (const cell of queued[c]) {
          const b = cell.box!;
          const group = [cell, read(isolate(raster, b, 21), true), read(isolate(raster, b, 34), true, 8),
            read(widen(isolate(raster, b, 26), 1.15), true)];
          if (b.h <= 9 || group.every(v => v.text !== cell.text)) {
            group.push(read(widen(isolate(raster, b, 19), 1.15), true),
              read(isolate(raster, b, 27), true, 8), read(widen(isolate(raster, b, 40), 1.3), true));
          }
          extra.set(cell, group);
          progress?.(0.55 + 0.45 * ++count / total);
        }
        const common = commonFormat(columns[c].map(cell => extra.get(cell) ?? [cell]));
        for (const [cell, group] of extra) {
          const result = vote(group, common);
          Object.assign(cell, result, { small: cell.box!.h <= 8 });
        }
      }
    }
    progress?.(1);
    return { readings, unusual, width: input.width, height: input.height };
  }
  return { scan, read, dispose() { api.End(); core.destroy(api); } };
}
