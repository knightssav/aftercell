/** Clean, axis-aligned screenshots only. Detect text bands before reading characters.
 * The lattice is reconstructed from repeated horizontal alignments, with blank slots.
 * All coordinates refer to the image passed by the caller. */
export interface Box { x: number; y: number; w: number; h: number }
export interface Raster { pixels: Uint8Array; width: number; height: number }
export interface Lattice {
  boxes: (Box | null)[][];
  raster: Raster;
  unusual: number[];
}

const median = (a: number[]) => {
  const b = a.slice().sort((x, y) => x - y);
  return b.length ? b[Math.floor(b.length / 2)] : 0;
};

function runs(counts: ArrayLike<number>, threshold: number, maxGap: number) {
  const ranges: [number, number][] = [];
  let start = -1, last = -1;
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] < threshold) continue;
    if (start < 0 || i - last > maxGap + 1) {
      if (start >= 0) ranges.push([start, last + 1]);
      start = i;
    }
    last = i;
  }
  if (start >= 0) ranges.push([start, last + 1]);
  return ranges;
}

/** Normalize both a dark heading and a white body. Suppress through-going rules. */
function normalize(source: Raster): Raster {
  const { width: w, height: h, pixels } = source;
  if (w < 24 || h < 12 || w * h !== pixels.length || w * h > 12_000_000) throw new Error('Choose a clear crop of the table under 12 megapixels.');
  const out = new Uint8Array(w * h).fill(255);
  const col = new Uint32Array(w);
  const histogram = new Uint32Array(32);
  for (let y = 0; y < h; y++) {
    histogram.fill(0);
    const start = y * w;
    for (let i = start; i < start + w; i++) histogram[pixels[i] >> 3]++;
    let mode = 0;
    for (let i = 1; i < histogram.length; i++) if (histogram[i] > histogram[mode]) mode = i;
    const bg = mode * 8 + 4;
    const inverted = bg < 124;
    const span = Math.max(70, (inverted ? 255 - bg : bg) * 0.75 - 18);
    let ink = 0;
    for (let x = 0; x < w; x++) {
      const idx = start + x;
      const diff = (inverted ? pixels[idx] - bg : bg - pixels[idx]) - 18;
      const v = Math.max(0, Math.min(255, 255 - Math.round(diff * 255 / span)));
      out[idx] = v;
      if (v < 168) { col[x]++; ink++; }
    }
    if (ink > w * 0.68) out.fill(255, start, start + w);
  }
  for (let x = 0; x < w; x++) {
    if (col[x] < h * 0.62) continue;
    for (let y = 0; y < h; y++) out[y * w + x] = 255;
  }
  return { width: w, height: h, pixels: out };
}

function bands(raster: Raster, clean = true): Box[][] {
  const { width: w, height: h, pixels } = raster;
  const rows = new Uint32Array(h);
  for (let i = 0; i < pixels.length; i++) if (pixels[i] < 173) rows[Math.floor(i / w)]++;
  const ranges = runs(rows, 2, 1).filter(([start, end]) => end - start >= 4);
  const typicalHeight = median(ranges.map(([a, b]) => b - a));
  if (clean) {
    // Light grid rules on a dark header may run only the height of one band.
    let changed = false;
    for (const [y, end] of ranges) {
      if (end - y < 1.65 * typicalHeight) continue;
      for (let x = 0; x < w; x++) {
        let ink = 0;
        for (let q = y; q < end; q++) if (pixels[q * w + x] < 185) ink++;
        if (ink < 0.85 * (end - y)) continue;
        changed = true;
        for (let q = y; q < end; q++) pixels[q * w + x] = 255;
      }
    }
    if (changed) return bands(raster, false);
  }
  const lines: Box[][] = [];
  for (const [y, end] of ranges) {
    const height = end - y;
    if (height < typicalHeight * 0.36) continue;
    const columns = new Uint32Array(w);
    for (let i = y * w; i < end * w; i++) if (pixels[i] < 188) columns[i % w]++;
    const spans = runs(columns, 1, Math.max(4, Math.round(typicalHeight * 0.63)));
    const words = spans.filter(([a, b]) => b - a >= 2).map(([x, b]) => ({ x, y, w: b - x, h: height }));
    if (words.length) lines.push(words);
  }
  return lines;
}

function template(rows: Box[][]): Box[] {
  const votes = new Map<number, number>();
  for (const row of rows) if (row.length > 1) votes.set(row.length, (votes.get(row.length) ?? 0) + 1);
  const n = [...votes.keys()].sort((a, b) => votes.get(b)! - votes.get(a)! || b - a)[0];
  if (!n || rows.length < 2) throw new Error('No regular table found. Crop out the toolbar, title and page margins, then try again.');
  if (n > 30 || rows.length > 100 || rows.length * n > 800)
    throw new Error('Crop a smaller table for OCR (up to 30 columns, 100 rows and 800 cells).');
  const full = rows.filter(row => row.length === n);
  return Array.from({ length: n }, (_, i) => {
    const left = median(full.map(r => r[i].x)), right = median(full.map(r => r[i].x + r[i].w));
    return { x: left, w: right - left, y: 0, h: median(full.map(r => r[i].h)) };
  });
}

function center(b: Box) { return b.x + b.w / 2; }
function join(a: Box, b: Box): Box { return { ...a, w: b.x + b.w - a.x }; }

function align(observed: Box[], cols: Box[]): (Box | null)[] {
  const boxes = [...observed];
  while (boxes.length > cols.length) {
    let candidate = 0, best = Infinity;
    for (let i = 1; i < boxes.length; i++) {
      const gap = boxes[i].x - boxes[i - 1].x - boxes[i - 1].w;
      const merged = join(boxes[i - 1], boxes[i]);
      const d = gap + Math.min(...cols.map(col => Math.abs(center(merged) - center(col)))) / 2;
      if (d < best) { best = d; candidate = i - 1; }
    }
    boxes.splice(candidate, 2, join(boxes[candidate], boxes[candidate + 1]));
  }
  if (boxes.length === cols.length) return boxes;
  // Optimal ordered match with skips. A total row may omit one or more prices.
  const costs = Array.from({ length: boxes.length + 1 }, () => new Float64Array(cols.length + 1).fill(Infinity));
  costs[0].fill(0);
  const used = costs.map(row => new Uint8Array(row.length));
  for (let i = 1; i <= boxes.length; i++) for (let j = 1; j <= cols.length; j++) {
    const a = boxes[i - 1], b = cols[j - 1];
    const distance = Math.min(Math.abs(a.x - b.x), Math.abs(a.x + a.w - b.x - b.w), Math.abs(center(a) - center(b)));
    const match = costs[i - 1][j - 1] + distance + Math.abs(center(a) - center(b)) * 0.2;
    costs[i][j] = Math.min(match, costs[i][j - 1]);
    if (match < costs[i][j - 1]) used[i][j] = 1;
  }
  const result = Array<Box | null>(cols.length).fill(null);
  for (let i = boxes.length, j = cols.length; i > 0 && j > 0; j--)
    if (used[i][j]) result[j - 1] = boxes[--i];
  return result;
}

export function segment(source: Raster): Lattice {
  const raster = normalize(source), rows = bands(raster), cols = template(rows);
  const unusual: number[] = [];
  const boxes = rows.map((r, i) => {
    if (r.length !== cols.length) unusual.push(i);
    return align(r, cols);
  });
  return { raster, boxes, unusual };
}

/** Bilinear resampling with a quiet margin. The input band supplies polarity and bounds. */
export function isolate(raster: Raster, box: Box, height = 34): Raster {
  const scale = Math.min(5, height / box.h, 1800 / box.w);
  const margin = Math.round(height * 0.45);
  const w = Math.ceil(box.w * scale) + 2 * margin, h = Math.ceil(box.h * scale) + 2 * margin;
  const out = new Uint8Array(w * h).fill(255), { width, pixels } = raster;
  for (let y = margin; y < h - margin; y++) {
    const sy = (y - margin + 0.5) / scale + box.y - 0.5;
    const y0 = Math.max(0, Math.floor(sy)), y1 = Math.min(y0 + 1, raster.height - 1), v = sy - y0;
    for (let x = margin; x < w - margin; x++) {
      const sx = (x - margin + 0.5) / scale + box.x - 0.5;
      const x0 = Math.max(0, Math.floor(sx)), x1 = Math.min(x0 + 1, width - 1), u = sx - x0;
      const a = pixels[y0 * width + x0] * (1 - u) + pixels[y0 * width + x1] * u;
      const b = pixels[y1 * width + x0] * (1 - u) + pixels[y1 * width + x1] * u;
      out[y * w + x] = Math.min(255, Math.max(0, Math.round(a * (1 - v) + b * v)));
    }
  }
  return { width: w, height: h, pixels: out };
}
