import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { loadSim } from '../sim/wasm';

/** Raw WASM bytes, loaded once for every test file. */
export const wasmBytes = readFileSync(resolve(process.cwd(), '../sim/pkg/brainlings_sim_bg.wasm'));
await loadSim(wasmBytes);

// jsdom's Blob lacks text(); browsers have it.
if (!('text' in Blob.prototype)) {
  Object.defineProperty(Blob.prototype, 'text', {
    value(this: Blob) {
      return new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => {
          resolve(reader.result as string);
        };
        reader.readAsText(this);
      });
    },
  });
}

afterEach(() => {
  cleanup();
});
