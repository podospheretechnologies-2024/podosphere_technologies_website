import type { PortalPostState } from '../types/portal-content';

/** The words a client reads for each state, everywhere in the portal. */
export const PORTAL_POST_STATE_LABEL: Record<PortalPostState, string> = {
  needs_you: 'Needs you',
  changes_asked: 'Change asked',
  approved: 'Approved',
  planned: 'Planned',
  delayed: 'Delayed',
  checking: 'Being checked',
  published: 'Published',
};

/** Shown instead of the text while the agency changes a post the client sent back. */
export const WORKING_ON_CHANGE = 'Your team is working on your change';

/** Posts the client can approve in one request. */
export const APPROVE_MANY_MAX = 30;
