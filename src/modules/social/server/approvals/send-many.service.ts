import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import { HttpError } from '@/shared/server/http-error';
import { lastChangeRequest, readClientNotes } from '../../lib/client-notes';
import { postTitle } from '../../lib/post-title';
import type { SendManyResponse, SendManyResult } from '../../types/post';
import { notificationService } from '../notifications/notification.service';
import { agencyWhatsAppService } from '../whatsapp/agency-whatsapp.service';
import { approvalService } from './approval.service';
import { alertClient, assertActiveLogin } from './client-approval';
import { storedMedia } from './publishable';

function loadRows(organizationId: string, groups: string[]) {
  return prisma.socialPost.findMany({
    // Also the rows of other clients: a shared post is refused below.
    where: { organizationId, group: { in: groups }, deletedAt: null },
    orderBy: { createdAt: 'asc' },
    select: {
      group: true,
      customerId: true,
      parentPostId: true,
      approvalStep: true,
      content: true,
      media: true,
      description: true,
      settings: true,
    },
  });
}

type Row = Awaited<ReturnType<typeof loadRows>>[number];

/** Reasons that only count here: nobody looks at each post of a batch before it goes. */
function batchProblem(rows: Row[], customerId: string): string | null {
  if (rows.some((row) => row.customerId !== customerId)) {
    return 'It also goes to channels of another client.';
  }
  if (rows[0].approvalStep === 'REJECTED') {
    return 'A change was asked for. Edit the post first.';
  }
  const roots = rows.filter((row) => !row.parentPostId);
  if (roots.some((row) => row.description && storedMedia(row.media).length === 0)) {
    return 'It still needs an image or video.';
  }
  return null;
}

/** The same reasons as the "Send to client" button, without the sentence every row would repeat. */
function shortReason(error: unknown): string {
  if (!(error instanceof HttpError)) {
    console.error('[approvals] send-many failed', error);
    return 'Could not send this post. Please try again.';
  }
  return error.message.replace(/^This post cannot go to the client yet\.\s*/, '');
}

/**
 * Sends several drafts of one client to that client. A post that cannot go is left as it is and
 * comes back with its name and the reason; it does not stop the rest. The client gets one email for
 * the whole batch. Without `send` nothing changes: it only says what would happen.
 */
export async function sendManyToClient(
  organizationId: string,
  customerId: string,
  groups: readonly string[],
  { send, byUserId }: { send: boolean; byUserId: string }
): Promise<SendManyResponse> {
  const customer = await prisma.socialCustomer.findFirst({
    where: { id: customerId, organizationId, deletedAt: null },
    select: { id: true, name: true },
  });
  if (!customer) throw new HttpError(404, 'Client not found');
  await assertActiveLogin(organizationId, customer);

  const unique = [...new Set(groups)];
  const rowsByGroup = new Map<string, Row[]>();
  for (const row of await loadRows(organizationId, unique)) {
    rowsByGroup.set(row.group, [...(rowsByGroup.get(row.group) ?? []), row]);
  }

  const results: SendManyResult[] = [];
  const checked: ({ group: string; own: Row[] } & Awaited<
    ReturnType<typeof approvalService.checkSubmitToClient>
  >)[] = [];
  for (const group of unique) {
    const rows = rowsByGroup.get(group) ?? [];
    const own = rows.filter((row) => row.customerId === customerId);
    if (own.length === 0) {
      results.push({ group, name: 'Unknown post', ok: false, error: 'Post not found.' });
      continue;
    }
    const root = own.find((row) => !row.parentPostId) ?? own[0];
    const name = postTitle(root.content) ?? 'Post without text';
    const problem = batchProblem(rows, customerId);
    if (problem) {
      results.push({ group, name, ok: false, error: problem });
      continue;
    }
    try {
      const check = await approvalService.checkSubmitToClient(organizationId, customerId, group);
      checked.push({ group, own, ...check });
      results.push({ group, name, ok: true });
    } catch (error) {
      results.push({ group, name, ok: false, error: shortReason(error) });
    }
  }
  const whatsapp = await agencyWhatsAppService.approvalAlertPlan(organizationId, customerId);
  if (!send || checked.length === 0) return { clientName: customer.name, whatsapp, results };

  const moved = await approvalService.submitManyToClient(organizationId, checked);
  for (const { group, own } of checked) {
    if (!moved.has(group)) {
      const result = results.find((entry) => entry.group === group)!;
      result.ok = false;
      result.error = 'Someone else just sent or changed it. Look at it again.';
      continue;
    }
    const change = lastChangeRequest(own.flatMap((row) => readClientNotes(row.settings)));
    await logAudit({
      action: 'approval.submit_client',
      targetType: 'post_group',
      targetId: group,
      metadata: {
        customerId,
        batch: unique.length,
        ...(change ? { newVersion: true, clientAskedFor: change.text } : {}),
      },
    });
  }

  const sent = moved.size;
  if (sent > 0) {
    alertClient(organizationId, customerId);
    void notificationService
      .sentManyToClient(organizationId, {
        customerId,
        customerName: customer.name,
        sent,
        byUserId,
      })
      .catch((error) => console.error('[approvals] approval_needed notify failed', error));
  }
  return { clientName: customer.name, whatsapp, results };
}
