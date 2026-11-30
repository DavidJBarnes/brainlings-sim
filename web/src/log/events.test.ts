import { describe, expect, it, vi } from 'vitest';
import { MemoryKV } from '../test/harness';
import { EVENT_TYPES, EventLog, summarize } from './events';

describe('EventLog', () => {
  it('logs, persists, loads and clears', async () => {
    const kv = new MemoryKV();
    const onPersist = vi.fn();
    const log = new EventLog(kv, { sessionId: 's1', mirror: false, now: () => 'T', onPersist });
    const e = log.log('teach_end', 2, { frames: 5 });
    expect(e).toEqual({ ts: 'T', sessionId: 's1', slotId: 2, type: 'teach_end', data: { frames: 5 } });
    log.log('mode_change', null);
    await log.flush();
    expect(onPersist).toHaveBeenLastCalledWith(true);

    const again = new EventLog(kv, { sessionId: 's2', mirror: false });
    again.log('session_start', 0);
    await again.load();
    expect(again.all().map((x) => x.type)).toEqual(['teach_end', 'mode_change', 'session_start']);
    expect(JSON.parse(again.toJSON())).toHaveLength(3);
    expect(again.all()[2]?.ts).toMatch(/T/);
    again.clear();
    await again.flush();
    expect(again.all()).toEqual([]);
    expect(kv.data.get('brainlings-log-v1')).toEqual([]);
  });

  it('ignores non-array stored data and survives storage failures', async () => {
    const kv = new MemoryKV();
    kv.data.set('brainlings-log-v1', 'junk');
    const onPersist = vi.fn();
    const log = new EventLog(kv, { sessionId: 's', mirror: false, onPersist });
    await log.load();
    expect(log.all()).toEqual([]);
    kv.fail = true;
    await log.load();
    expect(onPersist).toHaveBeenCalledWith(false);
    log.log('export', 1);
    await log.flush();
    expect(onPersist).toHaveBeenLastCalledWith(false);
    expect(log.all()).toHaveLength(1);
    new EventLog(kv, { sessionId: 's', mirror: false }).log('import', 0);
  });

  it('mirrors to the console in dev', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    new EventLog(new MemoryKV(), { sessionId: 's', mirror: true }).log('good_job', 0);
    expect(info).toHaveBeenCalledWith('[brainlings]', expect.stringContaining('good_job'));
    info.mockRestore();
  });
});

describe('summarize', () => {
  it('counts types and tricks per slot', () => {
    const ev = (type: (typeof EVENT_TYPES)[number], slotId: number | null) => ({
      ts: '',
      sessionId: '',
      slotId,
      type,
      data: {},
    });
    const s = summarize([ev('teach_end', 0), ev('teach_end', 0), ev('teach_end', 1), ev('try_end', 1)]);
    expect(s.tricks).toBe(3);
    expect(s.tricksPerSlot).toEqual({ '0': 2, '1': 1 });
    expect(s.counts.try_end).toBe(1);
    expect(s.counts.import).toBe(0);
  });
});
