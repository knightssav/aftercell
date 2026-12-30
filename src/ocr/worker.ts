import { gunzipSync } from 'fflate';
import { initEngine } from './recognize.js';
import type { Tess } from './recognize.js';
import type { Raster } from './segment.js';

declare function TesseractCore(options: object): Promise<Tess>;

interface Payload { image: Raster; wasm: Uint8Array; language: Uint8Array }
const context = globalThis as unknown as {
  onmessage: (event: MessageEvent<Payload>) => void;
  postMessage: (message: object) => void;
};

context.onmessage = async ({ data }) => {
  try {
    const core = await TesseractCore({ wasmBinary: gunzipSync(data.wasm), TesseractProgress() {}, printErr() {} });
    const engine = initEngine(core, gunzipSync(data.language));
    const result = engine.scan(data.image, ratio => context.postMessage({ ratio }));
    engine.dispose();
    context.postMessage({ result });
  } catch (error) {
    context.postMessage({ error: error instanceof Error ? error.message : 'Unable to read the image.' });
  }
};
