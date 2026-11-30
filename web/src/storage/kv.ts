import { del, get, set } from 'idb-keyval';

/** Minimal async key-value store (IndexedDB in the app, fakes in tests). */
export interface KV {
  /** Reads a value. */
  get(key: string): Promise<unknown>;
  /** Writes a value. */
  set(key: string, value: unknown): Promise<void>;
  /** Deletes a value. */
  del(key: string): Promise<void>;
}

/** The IndexedDB-backed store. */
export const idbKV: KV = { get, set, del };
