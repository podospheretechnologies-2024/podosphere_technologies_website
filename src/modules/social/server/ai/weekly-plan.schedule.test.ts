import { describe, expect, it } from 'vitest';
import { nextPlanWeek, planSlot, postingMinute } from './weekly-plan.schedule';

const IST = 'Asia/Kolkata';

describe('nextPlanWeek', () => {
  it('plans the coming Monday to Sunday on the Friday sweep', () => {
    const week = nextPlanWeek(new Date('2026-12-25T04:00:00Z'), IST);
    expect(week.monday).toEqual({ year: 2026, month: 12, day: 28 });
    expect(week.start.toISOString()).toBe('2026-12-27T18:30:00.000Z');
    expect(week.end.toISOString()).toBe('2027-01-03T18:30:00.000Z');
    expect(week.plannedSince.toISOString()).toBe('2026-12-20T18:30:00.000Z');
  });

  it('never plans a week that already started', () => {
    // Monday 28 December, 09:00 in India.
    const week = nextPlanWeek(new Date('2026-12-28T03:30:00Z'), IST);
    expect(week.monday).toEqual({ year: 2027, month: 1, day: 4 });
  });

  it('uses the local day, not the UTC day', () => {
    // Still Sunday in UTC, already Monday in India.
    const now = new Date('2026-12-27T20:00:00Z');
    expect(nextPlanWeek(now, IST).monday.day).toBe(4);
    expect(nextPlanWeek(now, 'UTC').monday.day).toBe(28);
  });
});

describe('postingMinute', () => {
  it('prefers the same weekday, then the best hour, then 11:00', () => {
    const best = [
      { weekday: 3, hour: 19 },
      { weekday: 1, hour: 9 },
    ];
    expect(postingMinute(1, best)).toBe(9 * 60);
    expect(postingMinute(5, best)).toBe(19 * 60);
    expect(postingMinute(5, [])).toBe(11 * 60);
  });
});

describe('planSlot', () => {
  const week = nextPlanWeek(new Date('2026-12-25T04:00:00Z'), IST);

  it('posts at 11:00 local time when there is no history', () => {
    const slot = planSlot({ week, dayOffset: 0, timeZone: IST, bestHours: [], taken: new Set() });
    expect(slot.toISOString()).toBe('2026-12-28T05:30:00.000Z');
  });

  it('matches the best hour to the weekday, Sunday included', () => {
    const slot = planSlot({
      week,
      dayOffset: 6,
      timeZone: IST,
      bestHours: [
        { weekday: 1, hour: 9 },
        { weekday: 0, hour: 18 },
      ],
      taken: new Set(),
    });
    expect(slot.toISOString()).toBe('2027-01-03T12:30:00.000Z');
  });

  it('keeps two posts for the same channel and day apart', () => {
    const taken = new Set<number>();
    const input = { week, dayOffset: 2, timeZone: IST, bestHours: [], taken };
    const first = planSlot(input);
    const second = planSlot(input);
    expect(second.getTime() - first.getTime()).toBe(2 * 60 * 60 * 1000);
  });

  it('keeps the local hour across a clock change', () => {
    // New York moves its clocks on Sunday 14 March 2027.
    const spring = nextPlanWeek(new Date('2027-03-05T12:00:00Z'), 'America/New_York');
    const at = (dayOffset: number) =>
      planSlot({
        week: spring,
        dayOffset,
        timeZone: 'America/New_York',
        bestHours: [],
        taken: new Set(),
      }).toISOString();
    expect(at(5)).toBe('2027-03-13T16:00:00.000Z');
    expect(at(6)).toBe('2027-03-14T15:00:00.000Z');
  });
});
