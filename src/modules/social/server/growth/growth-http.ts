import 'server-only';
import { getAccess, type ClientPermission } from '@/shared/server/access';
import { resolveSelectedClientId, scopeFromAccess } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { ADS_HIDDEN } from '../../lib/insights';
import { growthClientFromScope, type GrowthClient } from './growth-scope';

export interface GrowthRequest {
  gc: GrowthClient;
  userId: string;
  userName: string;
  /** May write drafts and do other day-to-day work on the desk. */
  canDraft: boolean;
  /** May approve / send back tasks, decide ads and blogs, connect the store, change goals. */
  canReview: boolean;
  /** Organization owner / admin (connects org-wide logins such as Google Analytics). */
  isAdmin: boolean;
  /** May see this other client of the organization as well. */
  canSeeClient: (customerId: string) => boolean;
  /** May see ad spend, ROAS and ad suggestions: owner, admin, or the "View ads" right. */
  canViewAds: boolean;
  /** May see the names of the client's customers: owner, admin, or the "Leads" right. */
  canSeeCustomers: boolean;
  /** May read the client's comments and messages: owner, admin, or the "Inbox" right. */
  canReadInbox: boolean;
}

/**
 * Route-handler entry for every Growth Desk endpoint: logged-in user, one selected client,
 * and the client permission this action needs (view < draft < approve). `ads`: the answer holds ad
 * spend or ad suggestions, so the user also needs the "View ads" right.
 */
export async function growthRequest(
  permission: ClientPermission = 'view',
  { ads = false }: { ads?: boolean } = {}
): Promise<GrowthRequest> {
  const access = await getAccess();
  const scope = scopeFromAccess(access, await resolveSelectedClientId(), permission);
  const gc = await growthClientFromScope(scope);
  const canViewAds = access.can('ads_view', gc.customerId);
  if (ads && !canViewAds) throw new HttpError(403, ADS_HIDDEN);
  return {
    gc,
    userId: access.user.id,
    userName: access.user.name || access.user.email,
    canDraft: access.can('draft', gc.customerId),
    canReview: access.can('approve', gc.customerId),
    isAdmin: access.role === 'OWNER' || access.role === 'ADMIN',
    canSeeClient: (customerId) => access.can('view', customerId),
    canViewAds,
    canSeeCustomers: access.can('leads', gc.customerId),
    canReadInbox: access.can('inbox', gc.customerId),
  };
}
