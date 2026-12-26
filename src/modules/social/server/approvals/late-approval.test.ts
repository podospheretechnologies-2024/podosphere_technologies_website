import { describe, expect, it } from 'vitest';
import { isLateApproval, lateApprovalSlot } from './late-approval';

const timeZone = 'Asia/Kolkata';
// Monday 28 December 11:00 in India, approved on Wednesday at 16:00.
const publishDate = new Date('2026-12-28T05:30:00Z');
const now = new Date('2026-12-30T10:30:00Z');

describe('isLateApproval', () => {
  it('only counts slots more than 15 minutes in the past', () => {
    expect(isLateApproval(publishDate, new Date('2026-12-28T05:00:00Z'))).toBe(false);
    expect(isLateApproval(publishDate, new Date('2026-12-28T05:45:00Z'))).toBe(false);
    expect(isLateApproval(publishDate, new Date('2026-12-28T05:46:00Z'))).toBe(true);
  });
});

describe('lateApprovalSlot', () => {
  it('moves to the same clock time tomorrow', () => {
    expect(lateApprovalSlot({ publishDate, now, timeZone, queued: [] }).toISOString()).toBe(
      '2026-12-31T05:30:00.000Z'
    );
  });

  it('skips days that already have a queued post, whatever its time', () => {
    const queued = [new Date('2026-12-31T14:00:00Z'), new Date('2026-12-31T19:00:00Z')];
    // The second one is already 1 January in India, so both days are taken.
    expect(lateApprovalSlot({ publishDate, now, timeZone, queued }).toISOString()).toBe(
      '2027-01-02T05:30:00.000Z'
    );
  });

  it('spreads posts that are approved one after the other', () => {
    const queued: Date[] = [];
    for (let i = 0; i < 3; i += 1) {
      queued.push(lateApprovalSlot({ publishDate, now, timeZone, queued }));
    }
    expect(queued.map((date) => date.toISOString().slice(0, 10))).toEqual([
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
  });
});
