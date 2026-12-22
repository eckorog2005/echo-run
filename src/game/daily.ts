import type { DeathCause } from './model.ts';
import { hashString } from './rng.ts';
import type { KeyValueStore } from '../storage.ts';

/** How a counted attempt ended: a death, or the player leaving it partway (closing or reloading the page). */
export type DailyEnd = DeathCause | { kind: 'left' };

export interface DailyRecord {
  score: number;
  erased: number;
  cause: DailyEnd;
}

/** Local calendar date as YYYY-MM-DD. */
export function dateKey(d: Date = new Date()): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export function dailySeed(key: string): number {
  return hashString(`echo-run/${key}`);
}

const storageKey = (key: string): string => `echo-daily:${key}`;

export function loadDaily(store: KeyValueStore, key: string): DailyRecord | null {
  const raw = store.get(storageKey(key));
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as DailyRecord;
    return typeof v.score === 'number' ? v : null;
  } catch {
    return null;
  }
}

export function saveDaily(store: KeyValueStore, key: string, rec: DailyRecord): void {
  store.set(storageKey(key), JSON.stringify(rec));
}

/**
 * Claims the day's counted attempt as a daily run starts, saving it as left with no orbs until the run
 * saves its progress. Returns false if the day's attempt was already used.
 */
export function claimDaily(store: KeyValueStore, key: string): boolean {
  if (loadDaily(store, key)) return false;
  saveDaily(store, key, { score: 0, erased: 0, cause: { kind: 'left' } });
  return true;
}
