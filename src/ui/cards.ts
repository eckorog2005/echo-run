import { ERASER_EVERY, ROUND_TICKS, TICK } from '../game/constants.ts';
import type { RunResult, TitleInfo, WaitingReplay } from '../game/session.ts';

export type TitleAction = 'daily' | 'endless' | 'shared';
export type DeathAction = 'again' | 'replay' | 'menu' | 'shared';

export interface Button<A extends string> {
  action: A;
  label: string;
  style: 'primary' | 'secondary' | 'ghost';
}

export interface LegendItem {
  dot: 'self' | 'echo' | 'orb' | 'erase';
  text: string;
}

/** The note about a replay link waiting to be watched, with the label of its Watch button. */
export interface WaitingNote {
  text: string;
  button: string;
  /** Asks the player to play first, because watching would show them today's course. */
  playFirst: boolean;
}

export interface TitleCard {
  legend: readonly LegendItem[];
  today: string;
  /** Today's counted score, e.g. "3 orbs"; null until the counted attempt is done. */
  todayScore: string | null;
  shareLine: string | null;
  waiting: WaitingNote | null;
  buttons: readonly Button<TitleAction>[];
}

export interface DeathCard {
  badge: { text: string; muted: boolean } | null;
  headline: string;
  score: number;
  summary: string;
  /** The endless best after this run; null for daily runs. */
  best: number | null;
  shareLine: string | null;
  waiting: WaitingNote | null;
  buttons: readonly Button<DeathAction>[];
}

const plural = (n: number, word: string, many = `${word}s`): string =>
  `${n} ${n === 1 ? word : many}`;

function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen
    ? 'th'
    : (({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th');
  return `${n}${suffix}`;
}

const roundSeconds = `${Math.round(ROUND_TICKS * TICK)} seconds`;

const BADGES: Record<RunResult['outcome']['kind'], DeathCard['badge']> = {
  counted: { text: 'Daily result saved', muted: false },
  practice: { text: 'Practice run', muted: true },
  newBest: { text: 'New best', muted: false },
  plain: null,
};

export function waitingNote(w: WaitingReplay | null): WaitingNote | null {
  if (!w) return null;
  if (w.spoils)
    return {
      text: "Play first? This replay is of today's daily, so watching it now shows you the course before the run that counts.",
      button: 'Watch anyway',
      playFirst: true,
    };
  const run = w.isToday ? "today's daily" : w.day ? `the ${w.day} daily` : 'an endless run';
  return { text: `A shared replay is waiting: ${run}.`, button: 'Watch', playFirst: false };
}

export function titleCard(info: TitleInfo): TitleCard {
  const played = info.daily;
  return {
    legend: [
      { dot: 'self', text: 'You' },
      { dot: 'echo', text: 'Your echoes, copying every move you made' },
      { dot: 'orb', text: `The orb. Reach it within ${roundSeconds}` },
      {
        dot: 'erase',
        text: `Every ${ordinal(ERASER_EVERY)} round: an eraser that deletes your oldest echo`,
      },
    ],
    today: info.today,
    todayScore: played ? plural(played.score, 'orb') : null,
    shareLine: played ? info.shareLine : null,
    waiting: waitingNote(info.waiting),
    buttons: [
      { action: 'daily', label: played ? 'Practice daily' : 'Daily run', style: 'primary' },
      { action: 'endless', label: 'Endless', style: 'secondary' },
    ],
  };
}

export function deathCard(result: RunResult, waiting: WaitingReplay | null = null): DeathCard {
  const { cause, score, erased, outcome } = result;
  const lead = cause.kind === 'time' ? `The orb fades after ${roundSeconds}. ` : '';
  const made =
    score === 0
      ? 'No orbs this time.'
      : `You made ${plural(score, 'echo', 'echoes')}${erased > 0 ? ` and erased ${erased}` : ''}.`;
  return {
    badge: BADGES[outcome.kind],
    headline: cause.kind === 'echo' ? `Caught by echo #${cause.n}` : 'Out of time',
    score,
    summary: lead + made,
    best: result.mode === 'endless' ? result.best : null,
    shareLine: outcome.kind === 'counted' ? outcome.shareLine : null,
    waiting: waitingNote(waiting),
    buttons: [
      { action: 'again', label: 'Run again', style: 'primary' },
      { action: 'replay', label: 'Watch replay', style: 'secondary' },
      { action: 'menu', label: 'Menu', style: 'ghost' },
    ],
  };
}
