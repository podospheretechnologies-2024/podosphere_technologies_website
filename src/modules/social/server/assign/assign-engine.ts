import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { notificationService } from '../notifications/notification.service';
import { matchRule, nextInTurn } from './assign-match';
import { eligibleMembers, type AssignRight } from './assign-members';
import { findTwinOwners, loadSubject, type AssignKind, type SubjectRow } from './assign-subject';

/** Another chat of the same client may be on its turn right now. */
const TX = { maxWait: 10_000, timeout: 15_000 };
const NOBODY_ALERT_HOURS = 6;

export interface AssignRequest {
  kind: AssignKind;
  id: string;
  customerId: string | null;
  /** No alerts: many at once, or the same person was already announced as a chat. */
  quiet?: boolean;
}

export type AssignOutcome =
  | { result: 'assigned'; assigneeId: string }
  /** Nothing to do: it is off, the chat has an owner, or someone took it meanwhile. */
  | { result: 'kept' }
  /** Nobody of the team may get it. */
  | { result: 'nobody' };

const KEPT: AssignOutcome = { result: 'kept' };
const rightFor = (kind: AssignKind): AssignRight => (kind === 'lead' ? 'leads' : 'inbox');
const ids = (value: Prisma.JsonValue): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

async function mayOpen(
  tx: Prisma.TransactionClient,
  row: SubjectRow,
  customerId: string,
  kind: AssignKind,
  userIds: readonly string[]
) {
  return eligibleMembers(tx, row.organizationId, customerId, rightFor(kind), userIds);
}

interface Pick {
  memberId: string;
  /** Moves the turn on, once the chat is really given. */
  moveOn?: () => Promise<unknown>;
}

async function pickMember(
  tx: Prisma.TransactionClient,
  row: SubjectRow,
  { kind, id }: AssignRequest,
  customerId: string
): Promise<Pick | null> {
  const twins = await findTwinOwners(tx, row, { kind, id });
  const mayTwin = await mayOpen(tx, row, customerId, kind, twins);
  const twin = twins.find((userId) => mayTwin.has(userId));
  if (twin) return { memberId: twin };

  const [rules, settings] = await Promise.all([
    tx.socialChatAssignRule.findMany({
      where: { customerId, active: true },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    }),
    tx.socialChatAssignSettings.findUniqueOrThrow({ where: { customerId } }),
  ]);
  const rule = matchRule(
    rules.map((item) => ({
      id: item.id,
      active: item.active,
      cursor: item.cursor,
      memberIds: ids(item.memberIds),
      channels: ids(item.channels),
      countries: ids(item.countries),
      productWords: ids(item.productWords),
    })),
    row.subject
  );
  const fallback = ids(settings.fallbackMemberIds);
  const eligible = await mayOpen(tx, row, customerId, kind, [
    ...(rule?.memberIds ?? []),
    ...fallback,
  ]);

  const fromRule = rule && nextInTurn(rule.memberIds, rule.cursor, eligible);
  if (fromRule) {
    return {
      memberId: fromRule.memberId,
      moveOn: () =>
        tx.socialChatAssignRule.updateMany({
          where: { id: rule.id },
          data: { cursor: fromRule.cursor },
        }),
    };
  }
  const next = nextInTurn(fallback, settings.fallbackCursor, eligible);
  return (
    next && {
      memberId: next.memberId,
      moveOn: () =>
        tx.socialChatAssignSettings.updateMany({
          where: { customerId },
          data: { fallbackCursor: next.cursor },
        }),
    }
  );
}

/** Only while the owner is still who we saw: a person's own choice at the same moment stands. */
async function claim(
  tx: Prisma.TransactionClient,
  { kind, id }: AssignRequest,
  before: string | null,
  assigneeId: string | null
): Promise<boolean> {
  const change = {
    where: { id, assigneeId: before },
    data: { assigneeId, assignedAt: assigneeId ? new Date() : null },
  };
  const { count } =
    kind === 'thread'
      ? await tx.socialInboxThread.updateMany(change)
      : kind === 'lead'
        ? await tx.socialLead.updateMany(change)
        : await tx.whatsAppConversation.updateMany(change);
  return count > 0;
}

/**
 * One at a time per client: the lock on its settings row lets each chat see what the one before got.
 * So turns are not skipped, and a lead and a chat of one person that arrive together end up with the
 * same owner. The lock has to be the first read: later ones then see what the others wrote.
 */
function giveAway(request: AssignRequest, customerId: string) {
  return prisma.$transaction(
    async (tx): Promise<{ outcome: AssignOutcome; row: SubjectRow | null }> => {
      await tx.$queryRaw`
        SELECT id FROM social_chat_assign_settings WHERE customerId = ${customerId} FOR UPDATE`;
      const row = await loadSubject(tx, request.kind, request.id);
      if (!row || row.customerId !== customerId) return { outcome: KEPT, row };
      const { assigneeId } = row;
      if (
        assigneeId &&
        (await mayOpen(tx, row, customerId, request.kind, [assigneeId])).has(assigneeId)
      ) {
        return { outcome: KEPT, row };
      }

      const pick = await pickMember(tx, row, request, customerId);
      if (!(await claim(tx, request, assigneeId, pick?.memberId ?? null))) {
        return { outcome: KEPT, row };
      }
      await pick?.moveOn?.();
      return {
        outcome: pick ? { result: 'assigned', assigneeId: pick.memberId } : { result: 'nobody' },
        row,
      };
    },
    TX
  );
}

async function tell(outcome: AssignOutcome, row: SubjectRow, customerId: string): Promise<void> {
  if (outcome.result === 'assigned') {
    await notificationService.create({
      organizationId: row.organizationId,
      customerId,
      type: 'chat_assigned',
      content: `You got ${row.what}.`,
      link: row.link,
      recipientUserId: outcome.assigneeId,
      email: false,
    });
    return;
  }
  const client = await prisma.socialCustomer.findUnique({
    where: { id: customerId },
    select: { name: true },
  });
  const start = `${client?.name ?? 'A client'}: nobody could get a new chat or lead.`;
  await notificationService.create({
    organizationId: row.organizationId,
    customerId,
    type: 'alert',
    content: `${start} Check the team in Settings > Who gets new chats.`,
    link: '/dashboard/social/settings?tab=assign',
    adminOnly: true,
    email: false,
    dedupeHours: NOBODY_ALERT_HOURS,
    dedupePrefix: start,
  });
}

/**
 * Gives a new chat or lead to someone in the team, when the client has this switched on. An owner who
 * can still open it keeps it. Never throws: the message is stored, whatever happens here.
 */
export async function assignNew(request: AssignRequest): Promise<AssignOutcome> {
  const { customerId } = request;
  try {
    if (!customerId) return KEPT;
    const settings = await prisma.socialChatAssignSettings.findUnique({
      where: { customerId },
      select: { autoAssign: true, assignCrmChats: true },
    });
    if (!settings?.autoAssign) return KEPT;

    // Most messages come in a chat that has its owner: no lock for those.
    const seen = await loadSubject(prisma, request.kind, request.id);
    if (!seen || (seen.fromCrm && !settings.assignCrmChats)) return KEPT;
    if (seen.assigneeId) {
      const right = rightFor(request.kind);
      const may = await eligibleMembers(prisma, seen.organizationId, customerId, right, [
        seen.assigneeId,
      ]);
      if (may.has(seen.assigneeId)) return KEPT;
    }

    const { outcome, row } = await giveAway(request, customerId);
    if (row && !request.quiet && outcome.result !== 'kept') await tell(outcome, row, customerId);
    return outcome;
  } catch (error) {
    console.error(`[assign] ${request.kind} ${request.id} was not given to anyone`, error);
    return KEPT;
  }
}
