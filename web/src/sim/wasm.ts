import init, {
  Session,
  Trainer,
  check_course,
  dataset_append,
  dataset_len,
  fresh_brain,
  type InitInput,
} from '@sim';

export { Session, Trainer, check_course, dataset_append, dataset_len, fresh_brain };

let ready: Promise<void> | null = null;

/** Loads the WASM module once; later calls reuse the same promise. */
export function loadSim(source?: InitInput): Promise<void> {
  if (!ready) ready = init(source ? { module_or_path: source } : undefined).then(() => undefined);
  return ready;
}
