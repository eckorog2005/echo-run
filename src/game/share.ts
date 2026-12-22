import type { DailyEnd, DailyRecord } from './daily.ts';

function ending(end: DailyEnd): string {
  if (end.kind === 'echo') return `caught by #${end.n}`;
  return end.kind === 'time' ? 'out of time' : 'left mid-run';
}

export function shareText(key: string, rec: DailyRecord): string {
  const parts = [`Echo Run ${key}`, `${rec.score} orb${rec.score === 1 ? '' : 's'}`];
  if (rec.erased > 0) parts.push(`${rec.erased} erased`);
  parts.push(ending(rec.cause));
  return parts.join(' · ');
}
