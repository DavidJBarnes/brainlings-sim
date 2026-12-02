/** Minimal async key-value store (the event log keeps its events in one, in memory). */
export interface KV {
  /** Reads a value. */
  get(key: string): Promise<unknown>;
  /** Writes a value. */
  set(key: string, value: unknown): Promise<void>;
  /** Deletes a value. */
  del(key: string): Promise<void>;
}

/** An in-memory KV, with a failure switch for tests. Nothing is kept on the device (#119). */
export class MemoryKV implements KV {
  data = new Map<string, unknown>();
  fail = false;
  get(key: string): Promise<unknown> {
    return this.fail
      ? Promise.reject(new Error('get'))
      : Promise.resolve(structuredClone(this.data.get(key)));
  }
  set(key: string, value: unknown): Promise<void> {
    if (this.fail) return Promise.reject(new Error('set'));
    this.data.set(key, structuredClone(value));
    return Promise.resolve();
  }
  del(key: string): Promise<void> {
    this.data.delete(key);
    return Promise.resolve();
  }
}
