/** Switcher / cookie value for the admin-only Unassigned bucket (`customerId = null`). */
export const UNASSIGNED_CLIENT_SCOPE = 'unassigned' as const;

export type UnassignedClientScope = typeof UNASSIGNED_CLIENT_SCOPE;

/** What a user may do on one client. OWNER/ADMIN have everything. */
export interface ClientRights {
  draft: boolean;
  publish: boolean;
  approve: boolean;
  adsView: boolean;
}
