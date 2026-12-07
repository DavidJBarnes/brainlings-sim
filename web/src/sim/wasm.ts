import init, {
  Session,
  Trainer,
  Race,
  race_winner,
  check_course,
  dataset_append,
  dataset_len,
  fresh_brain,
  iq_test,
  type InitInput,
} from '@sim';

export {
  Session,
  Trainer,
  Race,
  race_winner,
  check_course,
  dataset_append,
  dataset_len,
  fresh_brain,
  iq_test,
};

let ready: Promise<void> | null = null;

/** Loads the WASM module once; later calls reuse the same promise. */
export function loadSim(source?: InitInput): Promise<void> {
  if (!ready) ready = init(source ? { module_or_path: source } : undefined).then(() => undefined);
  return ready;
}
