export interface AgencyOverview {
  /** First and last day (YYYY-MM-DD) of the 30-day numbers, today included. */
  range: { from: string; to: string };
  postsDue: number;
  drafts: number;
  /** Lead records saved in this app, from every source. */
  leads: number;
  inboxWaiting: number;
  syncErrors: number;
  spend30d: number | null;
  followers: number | null;
  clients: number;
  /**
   * Only under "All clients" (OWNER/ADMIN): channels not mapped to any client. Never part of the
   * totals above (rule R3).
   */
  unassigned?: { channels: number; followers: number | null } | null;
}
