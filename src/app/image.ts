import type { Scan } from '../ocr/recognize.js';
import { LIMITS } from '../core/table.js';

export function asset(id: string): Uint8Array<ArrayBuffer> {
  const binary = atob(document.getElementById(id)!.textContent!.trim());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function inspectImage(file: File, progress: (p: number) => void, signal: AbortSignal): Promise<Scan> {
  if (file.size > LIMITS.bytes) throw new Error('Choose an image under 12 MB.');
  const bitmap = await createImageBitmap(file);
  const { width, height } = bitmap;
  if (width * height > 12_000_000 || width > 10000 || height > 10000) {
    bitmap.close();
    throw new Error('Crop just the table, under 12 megapixels.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const pixels = new Uint8Array(width * height);
  for (let k = 0; k < rgba.length; k += 4)
    pixels[k >> 2] = (77 * rgba[k] + 150 * rgba[k + 1] + 29 * rgba[k + 2]) >> 8;
  canvas.width = 0;
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  // Each scan owns a short-lived worker. No persistent filesystem, cache or model fetch.
  const url = URL.createObjectURL(new Blob([asset('reader')], { type: 'text/javascript' }));
  const worker = new Worker(url);
  try {
    const wasm = asset('wasm'), language = asset('language');
    return await new Promise<Scan>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true });
      worker.onerror = () => reject(new Error('Image reader unavailable in this browser. Use a current browser with WebAssembly SIMD, or paste a table.'));
      worker.onmessage = ({ data }) => {
        if (data.error) reject(new Error(data.error));
        else if (data.result) resolve(data.result);
        else if (data.ratio) progress(data.ratio);
      };
      worker.postMessage({ image: { width, height, pixels }, wasm, language }, [pixels.buffer, wasm.buffer, language.buffer]);
    });
  } finally {
    worker.terminate();
    URL.revokeObjectURL(url);
  }
}
