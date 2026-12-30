import 'server-only';
import { cookies, headers } from 'next/headers';
import { UNASSIGNED_CLIENT_SCOPE, type ClientRights } from '@/shared/config/client-scope';
import { getAccess, requireClient, type AccessContext, type PermissionNeed } from './access';
import { HttpError } from './http-error';

export { UNASSIGNED_CLIENT_SCOPE };

/** httpOnly cookie set by the client switcher; read by `getClientScope`. */
export const CLIENT_SCOPE_COOKIE = 'podo_client';

/**
 * The set of clients a request may read, inside one organization (PODO_SOCIAL_CLIENT_PLAN.md 4.3).
 * `organizationId` is the tenant boundary; `customerIds` is the client boundary inside it.
 */
export interface ClientScope {
  organizationId: string;
  /**
   * `'all'` = every client of the organization (OWNER/ADMIN with no client picked).
   * `'unassigned'` = rows with `customerId = null` (OWNER/ADMIN only).
   */
  customerIds: 'all' | 'unassigned' | string[];
  /**
   * Set for a member of a client where members see only their own chats and leads (own-scope.ts).
   * Missing means no such limit: owners and admins, the client portal, API keys, webhooks, workers.
   */
  viewer?: ScopeViewer;
}

export interface ScopeViewer {
  userId: string;
  /** The clients where this person sees only their own. */
  restricted: { customerId: string; seeUnassigned: boolean }[];
}

export function isUnassignedClientId(id: string | null | undefined): boolean {
  return id === UNASSIGNED_CLIENT_SCOPE;
}

export function isConcreteCustomerIds(ids: ClientScope['customerIds']): ids is string[] {
  return Array.isArray(ids);
}

/** Single selected client id, or null for All / Unassigned / empty MEMBER list. */
export function singleAssignedCustomerId(scope: ClientScope): string | null {
  return isConcreteCustomerIds(scope.customerIds) && scope.customerIds.length === 1
    ? scope.customerIds[0]
    : null;
}

/** True when this row's customerId is visible in the current scope. */
export function customerIdAllowed(scope: ClientScope, customerId: string | null): boolean {
  if (scope.customerIds === 'all') return true;
  if (scope.customerIds === 'unassigned') return customerId === null;
  return customerId !== null && scope.customerIds.includes(customerId);
}

/** Clients the switcher may list. OWNER/ADMIN → `'all'`; MEMBER → assigned ids where they hold `permission` (any one of a list). */
export function listableClientIds(
  ctx: AccessContext,
  permission: PermissionNeed = 'view'
): 'all' | string[] {
  const needs = [permission].flat();
  return ctx.clientIds === 'all'
    ? 'all'
    : ctx.clientIds.filter((id) => needs.some((need) => ctx.can(need, id)));
}

/** OWNER/ADMIN always; a MEMBER only with the "View ads" right on every client of the scope. */
export function canViewAds(ctx: AccessContext, scope: ClientScope): boolean {
  return (
    ctx.role !== 'MEMBER' ||
    (isConcreteCustomerIds(scope.customerIds) &&
      scope.customerIds.length > 0 &&
      scope.customerIds.every((id) => ctx.can('ads_view', id)))
  );
}

/** What the signed-in user may do on one client, for the screens. The API checks it again. */
export function clientRights(ctx: AccessContext, customerId: string): ClientRights {
  const own = ctx.ownOnly?.get(customerId);
  return {
    ...(own ? { ownOnly: { userId: ctx.user.id, ...own } } : {}),
    draft: ctx.can('draft', customerId),
    publish: ctx.can('publish', customerId),
    approve: ctx.can('approve', customerId),
    adsView: ctx.can('ads_view', customerId),
  };
}

/** With what the member may see of the chats and leads of these clients. */
function memberScope(ctx: AccessContext, customerIds: string[]): ClientScope {
  const restricted = customerIds.flatMap((customerId) => {
    const own = ctx.ownOnly?.get(customerId);
    return own ? [{ customerId, seeUnassigned: own.seeUnassigned }] : [];
  });
  return {
    organizationId: ctx.organization.id,
    customerIds,
    ...(restricted.length > 0 ? { viewer: { userId: ctx.user.id, restricted } } : {}),
  };
}

/**
 * Pure: builds the scope from an already-loaded access context.
 * `selectedClientId` is the client picked in the switcher (cookie or `?client=`). A MEMBER only gets the
 * clients where they hold `permission`; asking for any other client gives 404, the same as `requireClient()`.
 * For a client they do see, the message says that the right is missing, so the screen can show it.
 * A MEMBER with no pick is pinned to their first assigned client so Instagram/Facebook lists never mix;
 * holding `permission` on no client at all gives 403 (`view` gives an empty scope, for empty lists).
 */
export function scopeFromAccess(
  ctx: AccessContext,
  selectedClientId?: string | null,
  permission: PermissionNeed = 'view'
): ClientScope {
  const organizationId = ctx.organization.id;
  const allowed = listableClientIds(ctx, permission);

  if (isUnassignedClientId(selectedClientId)) {
    if (ctx.role === 'MEMBER' || allowed !== 'all') {
      throw new HttpError(404, 'Not found');
    }
    return { organizationId, customerIds: 'unassigned' };
  }

  if (ctx.role === 'MEMBER') {
    const ids = allowed === 'all' ? [] : allowed;
    if (selectedClientId) {
      if (!ids.includes(selectedClientId)) {
        const seesClient = ctx.clientIds !== 'all' && ctx.clientIds.includes(selectedClientId);
        if (seesClient && ctx.can('view', selectedClientId)) {
          throw new HttpError(
            404,
            'You do not have permission for this on this client. Ask a workspace admin.'
          );
        }
        throw new HttpError(404, 'Not found');
      }
      return memberScope(ctx, [selectedClientId]);
    }
    // Without this a member would act on workspace-level rows (customerId null).
    if (ids.length === 0 && permission !== 'view') {
      throw new HttpError(403, 'You do not have permission to perform this action');
    }
    return memberScope(ctx, ids[0] ? [ids[0]] : []);
  }

  if (selectedClientId) {
    if (allowed !== 'all' && !allowed.includes(selectedClientId)) {
      throw new HttpError(404, 'Not found');
    }
    return { organizationId, customerIds: [selectedClientId] };
  }
  return { organizationId, customerIds: allowed };
}

/**
 * Switcher selection after dropping a stale cookie. MEMBERs never sit on
 * "All clients" — they keep a valid cookie pick or are pinned to their first assigned client.
 */
export function pinSelectedClientId(
  role: AccessContext['role'],
  clients: { id: string }[],
  fromCookie: string | null
): string | null {
  const allowed = clients.map((client) => client.id);
  if (fromCookie && allowed.includes(fromCookie)) return fromCookie;
  if (isUnassignedClientId(fromCookie) && (role === 'OWNER' || role === 'ADMIN')) {
    return UNASSIGNED_CLIENT_SCOPE;
  }
  if (role === 'MEMBER' && allowed.length > 0) return allowed[0];
  return null;
}

/**
 * Resolves the switcher selection: optional `?client=` (via `x-podo-client` from proxy), else `podo_client` cookie.
 * Empty / missing means "All clients" (no narrow).
 */
export async function resolveSelectedClientId(): Promise<string | null> {
  const headerStore = await headers();
  const fromQuery = headerStore.get('x-podo-client');
  if (fromQuery !== null) {
    const trimmed = fromQuery.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  const cookieStore = await cookies();
  const fromCookie = cookieStore.get(CLIENT_SCOPE_COOKIE)?.value?.trim();
  return fromCookie && fromCookie.length > 0 ? fromCookie : null;
}

/**
 * For making or using a login to a client's portal, which shows all of the client's chats and leads.
 * Someone who sees only their own here would get around that with it.
 */
export async function requirePortalLoginRight(customerId: string): Promise<AccessContext> {
  const ctx = await requireClient(customerId, 'approve');
  if (ctx.ownOnly?.has(customerId)) {
    throw new HttpError(
      403,
      'The client portal shows all chats and leads of this client, and you see only your own. Ask an owner or admin.'
    );
  }
  return ctx;
}

/** Request-time helper for route handlers. Workers and webhooks build a ClientScope from job data instead. */
export async function getClientScope(
  permission: PermissionNeed = 'view',
  selectedClientId?: string | null
): Promise<ClientScope> {
  const resolved =
    selectedClientId !== undefined ? selectedClientId : await resolveSelectedClientId();
  return scopeFromAccess(await getAccess(), resolved, permission);
}

/** For API-key requests: whole organization, or a single client when the key is scoped. */
export function organizationScope(organizationId: string, customerId?: string | null): ClientScope {
  if (customerId) {
    return { organizationId, customerIds: [customerId] };
  }
  return { organizationId, customerIds: 'all' };
}

export type ScopeWhere = {
  organizationId: string;
  customerId?: { in: string[] } | null;
};

/**
 * The one place that turns a scope into a Prisma `where` fragment.
 * `'all'` includes every row in the org (assigned and unassigned).
 * `'unassigned'` is `customerId = null` (OWNER/ADMIN only).
 */
export function scopeWhere(scope: ClientScope): ScopeWhere {
  if (scope.customerIds === 'all') return { organizationId: scope.organizationId };
  if (scope.customerIds === 'unassigned') {
    return { organizationId: scope.organizationId, customerId: null };
  }
  return { organizationId: scope.organizationId, customerId: { in: scope.customerIds } };
}

export type ScopeCustomerIds = ClientScope['customerIds'];

/**
 * `customerId` filter for a NULLABLE column (integrations, posts, threads, leads, media).
 * `'all'` → no filter, `'unassigned'` → `null`, list → `{ in }`.
 */
export function customerIdFilter(
  ids: ScopeCustomerIds = 'all'
): { in: string[] } | null | undefined {
  if (ids === 'all') return undefined;
  if (ids === 'unassigned') return null;
  return { in: ids };
}

/**
 * `customerId` filter for a REQUIRED column (rows that always belong to a client).
 * Unassigned can never match such a row, so it becomes an empty list.
 */
export function requiredCustomerIdFilter(
  ids: ScopeCustomerIds = 'all'
): { in: string[] } | undefined {
  if (ids === 'all') return undefined;
  if (ids === 'unassigned') return { in: [] };
  return { in: ids };
}

/** `scopeWhere` for models whose `customerId` is required. */
export function scopeWhereRequired(scope: ClientScope): {
  organizationId: string;
  customerId?: { in: string[] };
} {
  const filter = requiredCustomerIdFilter(scope.customerIds);
  return filter
    ? { organizationId: scope.organizationId, customerId: filter }
    : { organizationId: scope.organizationId };
}

/** Concrete client ids in scope (unassigned → none). `'all'` stays `'all'`. */
export function concreteCustomerIds(ids: ScopeCustomerIds): 'all' | string[] {
  if (ids === 'unassigned') return [];
  return ids;
}

/** Filter for `SocialCustomer.id` lists. Unassigned matches no client row. */
export function socialCustomerIdWhere(scope: ClientScope): { id?: { in: string[] } } {
  if (scope.customerIds === 'all') return {};
  if (scope.customerIds === 'unassigned') return { id: { in: [] } };
  return { id: { in: scope.customerIds } };
}
