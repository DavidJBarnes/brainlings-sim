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

/** Most lessons sent in one request: about 1.3 MB, well under the server's 2 MB request limit. */
export const LESSON_CHUNK = 800;

/** A dataset's samples: the header and the byte size of one sample. */
function parse(b: Uint8Array): { count: number; size: number; obs: number; version: number } {
  // Too short to be a dataset: nothing we can split or compare (passed along as it is).
  if (b.length < HEADER) return { version: -1, obs: -1, count: 0, size: 0 };
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const count = v.getUint32(8, true);
  return {
    version: v.getUint32(0, true),
    obs: v.getUint32(4, true),
    count,
    size: count ? (b.length - HEADER) / count : 0,
  };
}

/** A dataset (base64) made of `samples` (each `size` bytes) with `header`'s version and shape. */
function build(header: Uint8Array, samples: Uint8Array, count: number): string {
  const out = new Uint8Array(HEADER + samples.length);
  out.set(header.subarray(0, HEADER));
  new DataView(out.buffer).setUint32(8, count, true);
  out.set(samples, HEADER);
  return base64(out);
}

function sameSample(a: Uint8Array, i: number, b: Uint8Array, j: number, size: number): boolean {
  const ao = HEADER + i * size;
  const bo = HEADER + j * size;
  for (let k = 0; k < size; k++) if (a[ao + k] !== b[bo + k]) return false;
  return true;
}

/** How to bring the server's lessons from `before` to `after` (dataset base64): nothing; append only
 *  the new samples; or, rarely, replace them all. New lessons are added at the end, and at the cap
 *  the oldest are dropped first (#174), so `after` is usually `before` minus some old samples plus
 *  new ones at the end: those new ones are all the server needs, because it drops old ones by the
 *  same rule. */
export function lessonsDelta(
  before: string,
  after: string,
): { kind: 'none' } | { kind: 'append'; lessons: string } | { kind: 'replace'; lessons: string } {
  if (before === after) return { kind: 'none' };
  if (!before || !after) return { kind: 'replace', lessons: after };
  const a = bytes(before);
  const b = bytes(after);
  const pa = parse(a);
  const pb = parse(b);
  if (
    pa.version < 0 ||
    pa.version !== pb.version ||
    pa.obs !== pb.obs ||
    (pa.count && pb.count && pa.size !== pb.size)
  ) {
    return { kind: 'replace', lessons: after };
  }
  // Walk both in order: every kept old sample is found in `before`, in order; the first sample of
  // `after` with nothing left to match in `before` starts the new ones.
  let i = 0;
  let j = 0;
  for (; i < pb.count; i++) {
    while (j < pa.count && !sameSample(b, i, a, j, pb.size)) j++;
    if (j === pa.count) break;
    j++;
  }
  const added = pb.count - i;
  // Nothing new, or mostly new (not an addition to these lessons): replace them.
  if (added === 0 || i === 0) return { kind: 'replace', lessons: after };
  return { kind: 'append', lessons: build(b, b.subarray(HEADER + i * pb.size), added) };
}

/** Splits a dataset (base64) into datasets of at most `max` samples each, in order (one empty
 *  dataset stays one). */
export function splitLessons(lessons: string, max = LESSON_CHUNK): string[] {
  if (!lessons) return [lessons];
  const b = bytes(lessons);
  const { count, size } = parse(b);
  if (count <= max) return [lessons];
  const chunks: string[] = [];
  for (let start = 0; start < count; start += max) {
    const n = Math.min(max, count - start);
    chunks.push(build(b, b.subarray(HEADER + start * size, HEADER + (start + n) * size), n));
  }
  return chunks;
}
