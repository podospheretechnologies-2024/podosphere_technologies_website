import { describe, expect, it } from 'vitest';
import {
  LEAD_PUSH_RETRY_AGES_MS,
  LEAD_PUSH_RETRY_EVERY_MS,
  leadPushRetryRanges,
} from './lead-push-retry';

describe('leadPushRetryRanges', () => {
  it('picks a lead once per planned try and never after 24 hours', () => {
    const created = new Date('2026-12-26T00:00:00Z').getTime();
    let picked = 0;
    let lastPickedAge = 0;
    // One worker run every 10 minutes for two days, starting 3 minutes after the lead.
    for (let run = 0; run < 288; run += 1) {
      const now = created + 3 * 60_000 + run * LEAD_PUSH_RETRY_EVERY_MS;
      const due = leadPushRetryRanges(new Date(now)).some(
        (range) => created > range.gt.getTime() && created <= range.lte.getTime()
      );
      if (due) {
        picked += 1;
        lastPickedAge = now - created;
      }
    }
    expect(picked).toBe(LEAD_PUSH_RETRY_AGES_MS.length);
    expect(lastPickedAge).toBeLessThan(24 * 60 * 60_000);
  });
});
