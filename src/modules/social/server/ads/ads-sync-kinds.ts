/** `SocialSyncState.kind` of an ad account's rows. */

/** Set once, when the first 90 days of purchases and sales were read. */
export const ECOMMERCE_BACKFILL_KIND = 'ads.ecommerce.backfill';
/**
 * `lastSuccessAt`: when Meta was last asked for all numbers of the account, also if it had none.
 * `backfillDoneAt`: the last read of the full 90 days; nothing is missing since its first day.
 */
export const INSIGHTS_SYNC_KIND = 'ads.insights';
/** Days the first read goes back, today included. */
export const ECOMMERCE_BACKFILL_DAYS = 90;
