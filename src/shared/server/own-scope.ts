import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { scopeWhere, type ClientScope } from './client-scope';
import { HttpError } from './http-error';

/*
 * "Team members see only their own chats and leads", a switch per client. Everything that reads or
 * changes customer chats and leads for a signed-in person builds its `where` with `ownedWhere`.
 * own-scope.scan.test.ts fails for a file that does not, unless it is listed there with a reason.
 */

interface WhereOf {
  /** Instagram, Facebook and website chats, and comments. */
  thread: Prisma.SocialInboxThreadWhereInput;
  whatsapp: Prisma.WhatsAppConversationWhereInput;
  lead: Prisma.SocialLeadWhereInput;
}
export type OwnedKind = keyof WhereOf;

/** A direct message that a person wrote, ours or theirs. An automatic one after a comment is not. */
export const DIRECT_BY_PERSON: Prisma.SocialInboxMessageWhereInput = {
  OR: [{ kind: null }, { kind: 'dm', OR: [{ sentBy: null }, { sentBy: { not: 'auto' } }] }],
};

/**
 * Comments under a post are public, so every member sees them. A person's comments and direct
 * messages share one thread: with a direct message in it, it is a customer chat.
 */
const PUBLIC_COMMENTS: Prisma.SocialInboxThreadWhereInput = {
  kind: 'comment',
  messages: { none: DIRECT_BY_PERSON },
};

const ruleFor = (scope: ClientScope, customerId: string | null) =>
  scope.viewer?.restricted.find((rule) => rule.customerId === customerId);

/** True when this person sees only their own chats and leads of this client. */
export function isRestricted(scope: ClientScope, customerId: string | null): boolean {
  return ruleFor(scope, customerId) !== undefined;
}

/** True when this person sees only their own of any client in the scope. */
export function isRestrictedAnywhere(scope: ClientScope): boolean {
  return (scope.viewer?.restricted.length ?? 0) > 0;
}

/** True when chats and leads that nobody has are out of sight for this person. */
export function hidesUnassigned(scope: ClientScope, customerId: string | null): boolean {
  return ruleFor(scope, customerId)?.seeUnassigned === false;
}

/** What the person may see of a client's chats or leads; `{}` for everyone without the switch. */
export function ownWhere<K extends OwnedKind>(scope: ClientScope, kind: K): WhereOf[K] {
  const { viewer } = scope;
  if (!viewer || viewer.restricted.length === 0) return {};
  const restricted = viewer.restricted.map(({ customerId }) => customerId);
  const withUnassigned = viewer.restricted.flatMap(({ customerId, seeUnassigned }) =>
    seeUnassigned ? [customerId] : []
  );
  return {
    OR: [
      { customerId: { notIn: restricted } },
      { assigneeId: viewer.userId },
      ...(withUnassigned.length > 0
        ? [{ customerId: { in: withUnassigned }, assigneeId: null }]
        : []),
      ...(kind === 'thread' ? [PUBLIC_COMMENTS] : []),
    ],
  } as WhereOf[K];
}

/**
 * The `where` for chats and leads: the scope, what the person may see, and the caller's own filters.
 * Joined with AND, so no filter, like `assigneeId` or an `OR`, can replace the first two.
 */
export function ownedWhere<K extends OwnedKind>(
  scope: ClientScope,
  kind: K,
  ...filters: WhereOf[K][]
): WhereOf[K] {
  const parts = [scopeWhere(scope), ownWhere(scope, kind), ...filters];
  return { AND: parts.filter((part) => Object.keys(part).length > 0) } as WhereOf[K];
}

/** `ownWhere` for a chat or lead that is loaded already. Not for comments. */
export function mayOpenOwn(
  scope: ClientScope,
  row: { customerId: string | null; assigneeId: string | null }
): boolean {
  const rule = ruleFor(scope, row.customerId);
  if (!rule) return true;
  return row.assigneeId === null ? rule.seeUnassigned : row.assigneeId === scope.viewer?.userId;
}

/**
 * Everyone sees a public comment, but whoever sees only their own chats may give it to someone, or
 * write to its person, only while it is theirs or nobody's. `{}` for everyone without the switch.
 */
export function givableWhere(scope: ClientScope): Prisma.SocialInboxThreadWhereInput {
  const { viewer } = scope;
  if (!viewer || viewer.restricted.length === 0) return {};
  return {
    OR: [
      { customerId: { notIn: viewer.restricted.map(({ customerId }) => customerId) } },
      { assigneeId: viewer.userId },
      { assigneeId: null },
    ],
  };
}

/** The same for a chat that is loaded already. */
export function assertGivable(
  scope: ClientScope,
  row: { customerId: string | null; assigneeId: string | null }
): void {
  if (!isRestricted(scope, row.customerId)) return;
  if (row.assigneeId && row.assigneeId !== scope.viewer?.userId) {
    throw new HttpError(403, 'Someone else has this person. Ask them, an owner or an admin.');
  }
}

/** Someone who sees only their own may hand one on, but not leave it with nobody where it is lost. */
export function assertMayGive(
  scope: ClientScope,
  customerIds: readonly (string | null)[],
  assigneeId: string | null
): void {
  if (assigneeId === null && customerIds.some((id) => hidesUnassigned(scope, id))) {
    throw new HttpError(400, 'Pick who gets it. Only owners and admins can leave it with nobody.');
  }
}

/** For lists and sends that hold many people at once. */
export function assertSeesAll(scope: ClientScope, what: string): void {
  if (isRestrictedAnywhere(scope)) {
    throw new HttpError(
      403,
      `You see only your own chats of this client, so ${what} is for owners and admins.`
    );
  }
}
