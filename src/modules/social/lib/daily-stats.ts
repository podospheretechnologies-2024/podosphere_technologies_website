import { DAILY_METRICS } from '../config/daily-metrics';
import type { DailyNumbers, PostExtraMetrics } from '../types/analytics';

const number = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

/** Milliseconds as people say them: `8.4 s`, `3 min 5 s`, `2 h 10 min`. */
export function durationLabel(ms: number): string {
  const seconds = ms / 1000;
  if (seconds < 60) return `${Math.round(seconds * 10) / 10} s`;
  const whole = Math.round(seconds);
  const minutes = Math.floor(whole / 60);
  if (minutes < 60) return whole % 60 ? `${minutes} min ${whole % 60} s` : `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60
    ? `${number.format(hours)} h ${minutes % 60} min`
    : `${number.format(hours)} h`;
}

/** The saved daily numbers with their names, the most useful first; `skip` leaves out ones shown elsewhere. */
export function dailyStats(
  values: DailyNumbers,
  skip: readonly string[] = []
): { label: string; value: string }[] {
  return DAILY_METRICS.filter(({ key }) => values[key] !== undefined && !skip.includes(key)).map(
    ({ key, label, format }) => ({
      label,
      value: format === 'duration' ? durationLabel(values[key]) : number.format(values[key]),
    })
  );
}

/** The numbers only some post types have, for the ones this post has. */
export function postExtraStats(extra: PostExtraMetrics | null): { label: string; value: string }[] {
  if (!extra) return [];
  const count = (value: number | undefined) =>
    value === undefined ? undefined : number.format(value);
  const watchTime = extra.watchTimeAvgMs ?? extra.videoAvgTimeMs;
  const reactions = extra.reactions
    ? Object.values(extra.reactions).reduce((sum, value) => sum + value, 0)
    : undefined;
  const stats: [string, string | undefined][] = [
    ['Avg watch time', watchTime === undefined ? undefined : durationLabel(watchTime)],
    [
      'Skipped in 3 s',
      extra.skipRate === undefined ? undefined : `${Math.round(extra.skipRate * 10) / 10}%`,
    ],
    ['Follows', count(extra.follows)],
    ['Profile visits', count(extra.profileVisits)],
    ['Reposts', count(extra.reposts)],
    ['Taps forward', count(extra.navigation?.tap_forward)],
    ['Taps back', count(extra.navigation?.tap_back)],
    ['Exits', count(extra.navigation?.tap_exit)],
    ['Link clicks', count(extra.linkClicks)],
    ['Reactions', count(reactions)],
  ];
  return stats.flatMap(([label, value]) => (value === undefined ? [] : [{ label, value }]));
}
