import { describe, expect, it } from 'vitest';
import { claimDaily, dateKey, loadDaily, saveDaily } from '../../src/game/daily.ts';
import { shareText } from '../../src/game/share.ts';
import { memoryStore } from '../../src/storage.ts';

describe('daily', () => {
  it('formats local dates as YYYY-MM-DD', () => {
    expect(dateKey(new Date(2026, 0, 5))).toBe('2026-01-05');
  });

  it('claims only the first attempt of the day, saved as left until the run saves its progress', () => {
    const store = memoryStore();
    expect(claimDaily(store, '2026-10-02')).toBe(true);
    expect(loadDaily(store, '2026-10-02')).toEqual({
      score: 0,
      erased: 0,
      cause: { kind: 'left' },
    });
    saveDaily(store, '2026-10-02', { score: 9, erased: 1, cause: { kind: 'time' } });
    expect(claimDaily(store, '2026-10-02')).toBe(false);
    expect(loadDaily(store, '2026-10-02')?.score).toBe(9);
    expect(claimDaily(store, '2026-10-03')).toBe(true);
  });

  it('ignores corrupt saved data', () => {
    const store = memoryStore();
    store.set('echo-daily:2026-10-02', '{nope');
    expect(loadDaily(store, '2026-10-02')).toBeNull();
  });
});

describe('shareText', () => {
  it('describes an echo death with erasers used', () => {
    expect(shareText('2026-10-02', { score: 14, erased: 2, cause: { kind: 'echo', n: 9 } })).toBe(
      'Echo Run 2026-10-02 · 14 orbs · 2 erased · caught by #9',
    );
  });

  it('omits erasers when none were used and handles one orb', () => {
    expect(shareText('2026-10-02', { score: 1, erased: 0, cause: { kind: 'time' } })).toBe(
      'Echo Run 2026-10-02 · 1 orb · out of time',
    );
  });

  it('says when the player left the counted attempt partway', () => {
    expect(shareText('2026-10-02', { score: 3, erased: 0, cause: { kind: 'left' } })).toBe(
      'Echo Run 2026-10-02 · 3 orbs · left mid-run',
    );
  });
});
