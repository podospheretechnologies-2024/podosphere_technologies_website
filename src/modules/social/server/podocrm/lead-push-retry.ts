const MINUTE_MS = 60 * 1000;

/** The lead worker runs this often; each run looks at one slice of leads per try. */
export const LEAD_PUSH_RETRY_EVERY_MS = 10 * MINUTE_MS;

/** Ages at which an unsynced lead is pushed again: 6 tries at most, all in the first 24 hours. */
export const LEAD_PUSH_RETRY_AGES_MS = [10, 30, 60, 180, 480, 1200].map((min) => min * MINUTE_MS);

/**
 * `createdAt` ranges due for another push now. There is no attempt counter on the lead, so its
 * age decides: every lead falls into each range for one worker run only.
 */
export function leadPushRetryRanges(now: Date = new Date()): { gt: Date; lte: Date }[] {
  return LEAD_PUSH_RETRY_AGES_MS.map((age) => ({
    gt: new Date(now.getTime() - age - LEAD_PUSH_RETRY_EVERY_MS),
    lte: new Date(now.getTime() - age),
  }));
}
