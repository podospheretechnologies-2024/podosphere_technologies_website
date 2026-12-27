import type { MoneyPart } from '../lib/money-parts';

export interface AgencyOverview {
  /** First and last day (YYYY-MM-DD) of the 30-day numbers, today included. */
  range: { from: string; to: string };
  postsDue: number;
  drafts: number;
  /** Lead records saved in this app, from every source. */
  leads: number;
  inboxWaiting: number;
  syncErrors: number;
  /** Meta ads, one amount per currency. Null when no ad account is linked, or when `adsHidden`. */
  spend30d: MoneyPart[] | null;
  /** The user has no "View ads" right on this client. */
  adsHidden: boolean;
  followers: number | null;
  clients: number;
  /**
   * Only under "All clients" (OWNER/ADMIN): channels not mapped to any client. Never part of the
   * totals above (rule R3).
   */
  unassigned?: { channels: number; followers: number | null } | null;
}
