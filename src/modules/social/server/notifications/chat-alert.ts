import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { notificationService, type CreateNotificationInput } from './notification.service';

/**
 * An alert that names or links a chat or a lead. Where members see only their own, it goes to owners
 * and admins and to the person who has it, not to the client's whole team. `isNew`: it is about to be
 * shared out, and whoever gets it is told then. Comments are public, so everyone hears of those.
 */
export async function alertAboutChat(
  input: CreateNotificationInput & { customerId: string | null },
  {
    assigneeId = null,
    isNew = false,
    isComment = false,
  }: { assigneeId?: string | null; isNew?: boolean; isComment?: boolean }
): Promise<void> {
  const settings =
    input.customerId && !isComment
      ? await prisma.socialChatAssignSettings.findUnique({
          where: { customerId: input.customerId },
          select: { ownOnly: true, autoAssign: true, membersSeeUnassigned: true },
        })
      : null;
  const forAll =
    isComment ||
    !settings?.ownOnly ||
    (!assigneeId && settings.membersSeeUnassigned && !(isNew && settings.autoAssign));
  if (forAll) {
    await notificationService.create(input);
    return;
  }
  await notificationService.create({ ...input, adminOnly: true });
  if (!assigneeId) return;
  // An admin has the first one already.
  const member = await prisma.user.findFirst({
    where: { id: assigneeId, organizationId: input.organizationId, role: 'MEMBER' },
    select: { id: true },
  });
  if (member) {
    await notificationService.create({ ...input, recipientUserId: assigneeId, email: false });
  }
}

export function alertNewLead(
  organizationId: string,
  customerId: string | null,
  source: string,
  leadId: string
): Promise<void> {
  return alertAboutChat(
    {
      organizationId,
      customerId,
      type: 'new_lead',
      content: `New lead from ${source}.`,
      link: `/dashboard/social/leads?lead=${leadId}`,
    },
    { isNew: true }
  );
}
