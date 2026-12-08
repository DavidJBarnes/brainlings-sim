import type { KV } from '../storage/kv';

/** Every playtest event type. */
export const EVENT_TYPES = [
  'session_start',
  'mode_change',
  'world_edit',
  'slot_created',
  'slot_switched',
  'teach_start',
  'teach_end',
  'train_complete',
  'restyle',
  'teach_again',
  'iq_measured',
  'try_start',
  'try_end',
  'take_wheel',
  'good_job',
  // Train mode was removed (#112); its event names stay so older saved logs still load.
  'practice_start',
  'practice_chunk',
  'practice_end',
  'train_correction',
  'goal_start',
  'goal_demo',
  'goal_set',
  'goal_cancel',
  'goal_missing',
  'goal_step',
  'course_save',
  'course_load',
  'course_new',
  'course_time',
  'course_rename',
  'course_delete',
  'export',
  'import',
] as const;
/** A playtest event type. */
export type EventType = (typeof EVENT_TYPES)[number];

/** One structured playtest event. */
export interface LogEvent {
  /** ISO timestamp. */
  ts: string;
  /** Per-page-load correlation id. */
  sessionId: string;
  /** Active slot, if any. */
  slotId: number | null;
  /** Event type. */
  type: EventType;
  /** Event payload. */
  data: Record<string, unknown>;
}

/** Session summary shown in the parent panel. */
export interface LogSummary {
  /** Number of events per type. */
  counts: Record<EventType, number>;
  /** Teach sessions per slot (distinct tricks taught). */
  tricksPerSlot: Record<string, number>;
  /** Total distinct tricks taught. */
  tricks: number;
}

const LOG_KEY = 'brainlings-log-v1';

/** Options for the event log. */
export interface EventLogOptions {
  /** Correlation id for this page load. */
  sessionId: string;
  /** Mirror events to the console (dev builds). */
  mirror: boolean;
  /** Clock returning an ISO timestamp. */
  now?: () => string;
  /** Called after every persistence attempt with its success. */
  onPersist?: (ok: boolean) => void;
}

/** Structured event log, kept in memory (nothing is stored on the device). */
export class EventLog {
  private events: LogEvent[] = [];
  private queue: Promise<void> = Promise.resolve();
  private stopped = false;

  /** Creates a log over a key-value store. */
  constructor(
    private readonly kv: KV,
    private readonly opts: EventLogOptions,
  ) {}

  /** Loads previously stored events. */
  async load(): Promise<void> {
    try {
      const stored = await this.kv.get(LOG_KEY);
      if (Array.isArray(stored)) this.events = [...(stored as LogEvent[]), ...this.events];
    } catch {
      this.opts.onPersist?.(false);
    }
  }

  /** Records an event and persists the log. */
  log(type: EventType, slotId: number | null, data: Record<string, unknown> = {}): LogEvent {
    const event: LogEvent = {
      ts: (this.opts.now ?? (() => new Date().toISOString()))(),
      sessionId: this.opts.sessionId,
      slotId,
      type,
      data,
    };
    this.events.push(event);
    if (this.opts.mirror) console.info('[brainlings]', JSON.stringify(event));
    this.persist();
    return event;
  }

  /** Returns a copy of all events. */
  all(): LogEvent[] {
    return [...this.events];
  }

  /** Waits for pending writes. */
  flush(): Promise<void> {
    return this.queue;
  }

  /** Deletes all events. */
  clear(): void {
    this.events = [];
    this.persist();
  }

  /** Exports the log as pretty JSON. */
  toJSON(): string {
    return JSON.stringify(this.events, null, 2);
  }

  /** Stops persisting and deletes the stored log (used by a full reset). */
  async destroy(): Promise<void> {
    this.stopped = true;
    this.events = [];
    await this.queue;
    try {
      await this.kv.del(LOG_KEY);
    } catch {
      this.opts.onPersist?.(false);
    }
  }

  /** Queues a write of the current events. */
  private persist(): void {
    if (this.stopped) return;
    const snapshot = [...this.events];
    this.queue = this.queue.then(async () => {
      try {
        await this.kv.set(LOG_KEY, snapshot);
        this.opts.onPersist?.(true);
      } catch {
        this.opts.onPersist?.(false);
      }
    });
  }
}

/** Summarizes events: counts per type and Teach sessions per slot. */
export function summarize(events: LogEvent[]): LogSummary {
  const counts = Object.fromEntries(EVENT_TYPES.map((t) => [t, 0])) as Record<EventType, number>;
  const tricksPerSlot: Record<string, number> = {};
  for (const e of events) {
    counts[e.type] += 1;
    if (e.type === 'teach_end') {
      const key = String(e.slotId);
      tricksPerSlot[key] = (tricksPerSlot[key] ?? 0) + 1;
    }
  }
  return { counts, tricksPerSlot, tricks: counts.teach_end };
}
