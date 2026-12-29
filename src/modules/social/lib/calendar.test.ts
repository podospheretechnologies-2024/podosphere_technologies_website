import { describe, expect, it } from 'vitest';
import { readCalendarAddress } from './calendar';

const read = (query: string, phone = false) =>
  readCalendarAddress(new URLSearchParams(query), phone);

describe('the address of the calendar', () => {
  it('keeps the view, the day and the tag over a reload', () => {
    expect(read('view=month&day=2027-01-04&tag=t1')).toEqual({
      view: 'month',
      day: '2027-01-04',
      tagId: 't1',
    });
  });

  it('opens the week, or the list on a phone, unless the address says otherwise', () => {
    expect(read('')).toEqual({ view: 'week', day: undefined, tagId: null });
    expect(read('', true).view).toBe('list');
    expect(read('view=week', true).view).toBe('week');
    expect(read('day=2027-01-04', true).view).toBe('day');
  });

  it('leaves out what it does not know', () => {
    expect(read('view=year&day=2027-13-99&tag=')).toEqual({
      view: 'week',
      day: undefined,
      tagId: null,
    });
  });
});
