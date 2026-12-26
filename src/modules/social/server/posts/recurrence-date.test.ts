import { describe, expect, it } from 'vitest';
import { addRecurrenceInterval, nextRunDate } from './recurrence-date';

const at = (iso: string) => new Date(iso);

describe('addRecurrenceInterval', () => {
  it('keeps the time of day', () => {
    expect(addRecurrenceInterval(at('2026-12-31T04:30:00Z'), 'DAILY')).toEqual(
      at('2027-01-01T04:30:00Z')
    );
    expect(addRecurrenceInterval(at('2026-12-28T04:30:00Z'), 'WEEKLY')).toEqual(
      at('2027-01-04T04:30:00Z')
    );
  });

  it('uses the last day of a shorter month', () => {
    expect(addRecurrenceInterval(at('2027-01-31T10:00:00Z'), 'MONTHLY')).toEqual(
      at('2027-02-28T10:00:00Z')
    );
    expect(addRecurrenceInterval(at('2028-01-31T10:00:00Z'), 'MONTHLY')).toEqual(
      at('2028-02-29T10:00:00Z')
    );
    expect(addRecurrenceInterval(at('2026-12-15T10:00:00Z'), 'MONTHLY')).toEqual(
      at('2027-01-15T10:00:00Z')
    );
  });
});

describe('nextRunDate', () => {
  it('is the next interval when nothing was missed', () => {
    expect(
      nextRunDate(at('2026-12-26T10:00:00Z'), 'DAILY', { after: at('2026-12-26T10:00:05Z') })
    ).toEqual(at('2026-12-27T10:00:00Z'));
  });

  it('skips missed runs instead of posting them all at once', () => {
    expect(
      nextRunDate(at('2026-12-20T10:00:00Z'), 'DAILY', { after: at('2026-12-26T11:00:00Z') })
    ).toEqual(at('2026-12-27T10:00:00Z'));
  });

  it('honours a minimum gap', () => {
    expect(
      nextRunDate(at('2026-12-20T10:00:00Z'), 'DAILY', {
        after: at('2026-12-20T10:00:05Z'),
        minIntervals: 7,
      })
    ).toEqual(at('2026-12-27T10:00:00Z'));
  });
});
