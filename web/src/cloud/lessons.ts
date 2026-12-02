/** Bytes before the samples in a dataset: version, observation size and sample count (u32 each). */
const HEADER = 12;

function bytes(b64: string): Uint8Array {
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function base64(b: Uint8Array): string {
  let raw = '';
  for (let i = 0; i < b.length; i += 0x8000) raw += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(raw);
}

/** How to bring the server's lessons from `before` to `after` (dataset base64): nothing, append
 *  only the new samples (the usual case: a lesson adds to the end), or replace them all (e.g. when
 *  the cap dropped old samples). */
export function lessonsDelta(
  before: string,
  after: string,
): { kind: 'none' } | { kind: 'append'; lessons: string } | { kind: 'replace'; lessons: string } {
  if (before === after) return { kind: 'none' };
  if (!before || !after) return { kind: 'replace', lessons: after };
  const a = bytes(before);
  const b = bytes(after);
  const view = (x: Uint8Array) => new DataView(x.buffer, x.byteOffset, x.byteLength);
  const sameHead =
    a.length >= HEADER &&
    b.length > a.length &&
    view(a).getUint32(0, true) === view(b).getUint32(0, true) &&
    view(a).getUint32(4, true) === view(b).getUint32(4, true);
  let prefix = sameHead;
  for (let i = HEADER; prefix && i < a.length; i++) prefix = a[i] === b[i];
  if (!prefix) return { kind: 'replace', lessons: after };
  const out = new Uint8Array(HEADER + b.length - a.length);
  out.set(b.subarray(0, HEADER));
  view(out).setUint32(8, view(b).getUint32(8, true) - view(a).getUint32(8, true), true);
  out.set(b.subarray(a.length), HEADER);
  return { kind: 'append', lessons: base64(out) };
}
