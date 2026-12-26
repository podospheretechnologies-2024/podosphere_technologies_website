import { describe, expect, it } from 'vitest';
import { dayWindow, lastDays, monthToDate, todayIn } from './metric-window';

const INDIA = 'Asia/Kolkata';
/** 1 January 2027, 01:00 in India; still 31 December in UTC. */
const NOW = new Date('2026-12-31T19:30:00.000Z');

describe('metric windows', () => {
  it('counts the last days with today, by the workspace day', () => {
    expect(todayIn(INDIA, NOW)).toBe('2027-01-01');
    const window = lastDays(30, INDIA, NOW);
    expect(window).toEqual({
      fromDay: '2026-12-03',
      toDay: '2027-01-01',
      from: new Date('2026-12-03T00:00:00.000Z'),
      to: new Date('2027-01-01T00:00:00.000Z'),
      fromAt: new Date('2026-12-02T18:30:00.000Z'),
      until: new Date('2027-01-01T18:30:00.000Z'),
    });
    expect((window.to.getTime() - window.from.getTime()) / 86_400_000 + 1).toBe(30);
    expect(lastDays(7, INDIA, NOW).fromDay).toBe('2026-12-26');
  });

  it('starts "this month" on the 1st, also on the 1st itself', () => {
    expect(monthToDate(INDIA, NOW)).toMatchObject({ fromDay: '2027-01-01', toDay: '2027-01-01' });
    expect(monthToDate('UTC', NOW)).toMatchObject({ fromDay: '2026-12-01', toDay: '2026-12-31' });
  });

  it('falls back to India for a wrong time zone', () => {
    expect(dayWindow('2026-12-01', '2026-12-02', 'Not/AZone').fromAt).toEqual(
      new Date('2026-11-30T18:30:00.000Z')
    );
  });
});
