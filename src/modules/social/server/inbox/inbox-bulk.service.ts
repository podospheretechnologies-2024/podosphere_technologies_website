import 'server-only';
import { z } from 'zod';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import type { ClientScope } from '@/shared/server/client-scope';
import {
  assertMayGive,
  givableWhere,
  isRestrictedAnywhere,
  ownedWhere,
} from '@/shared/server/own-scope';
import { INBOX_LABEL_MAX, INBOX_LABELS_PER_THREAD } from '../../config/inbox';
import {
  INBOX_BULK_ACTIONS,
  type InboxBulkAction,
  type InboxBulkInput,
  type InboxBulkResult,
} from '../../types/inbox-tools';
import { assertInboxAssignee } from './inbox-members';

export const inboxBulkSchema = z
  .object({
    ids: z
      .array(z.string().uuid())
      .min(1, 'Pick at least one chat')
      .max(100, 'Up to 100 chats at once'),
    action: z.enum(INBOX_BULK_ACTIONS),
    assigneeId: z.string().uuid().nullable().optional(),
    label: z
      .string()
      .transform((label) => label.trim().slice(0, INBOX_LABEL_MAX).trimEnd())
      .optional(),
  })
  .refine(({ action, assigneeId }) => action !== 'assign' || assigneeId !== undefined, {
    message: 'Pick who gets the chats',
  })
  .refine(({ action, label }) => action !== 'label' || label, { message: 'Write a label' });

/** The same changes `inboxService.updateThread` makes for one chat. */
const CHANGES: Record<
  Exclude<InboxBulkAction, 'assign' | 'label'>,
  Prisma.SocialInboxThreadUpdateManyMutationInput
> = {
  close: { status: 'closed', unread: false, autoPausedAt: null },
  open: { status: 'open' },
  read: { unread: false },
  unread: { unread: true },
};

/** Adds the label where there is room. Returns how many chats hold it now. */
async function addLabel(where: Prisma.SocialInboxThreadWhereInput, label: string): Promise<number> {
  const threads = await prisma.socialInboxThread.findMany({
    where,
    select: { id: true, labels: { select: { label: true } } },
  });
  const name = label.toLowerCase();
  const holds = ({ labels }: (typeof threads)[number]) =>
    labels.some((item) => item.label.toLowerCase() === name);
  const missing = threads.filter((thread) => !holds(thread));
  const withRoom = missing.filter(({ labels }) => labels.length < INBOX_LABELS_PER_THREAD);
  if (withRoom.length > 0) {
    await prisma.socialInboxThreadLabel.createMany({
      data: withRoom.map(({ id }) => ({ threadId: id, label })),
      skipDuplicates: true,
    });
  }
  return threads.length - missing.length + withRoom.length;
}

/** One team change on many chats. Chats outside the scope are left alone and count as skipped. */
export async function updateInboxThreads(
  scope: ClientScope,
  { ids, action, assigneeId = null, label = '' }: InboxBulkInput
): Promise<InboxBulkResult> {
  const wanted = [...new Set(ids)];
  const where = ownedWhere(
    scope,
    'thread',
    { id: { in: wanted } },
    action === 'assign' ? givableWhere(scope) : {}
  );

  if (action === 'label') {
    const updated = await addLabel(where, label);
    return { updated, skipped: wanted.length - updated };
  }

  if (action === 'assign') {
    const clients = await prisma.socialInboxThread.findMany({
      where,
      distinct: ['customerId'],
      select: { customerId: true },
    });
    const customerIds = clients.map((thread) => thread.customerId);
    if (assigneeId) await assertInboxAssignee(scope.organizationId, assigneeId, customerIds);
    else assertMayGive(scope, customerIds, null);
  }
  // Counted first: the database may not count chats that already were as asked.
  const updated = await prisma.socialInboxThread.count({ where });
  await prisma.socialInboxThread.updateMany({
    where,
    data:
      action === 'assign'
        ? {
            assigneeId,
            assignedAt: assigneeId ? new Date() : null,
            takenByMember: isRestrictedAnywhere(scope),
          }
        : CHANGES[action],
  });
  return { updated, skipped: wanted.length - updated };
}
