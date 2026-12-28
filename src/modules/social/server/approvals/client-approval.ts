import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';

/**
 * Client approval (`SocialCustomer.clientApprovalSince`, null = off). While it is on, nothing made
 * after that moment is published for the client without their yes: every way to schedule a post
 * sends it to the client step instead, and the publisher checks once more.
 */
export interface ApprovingClient {
  id: string;
  name: string;
}

/** True when the publisher must not send this post out. Older posts keep their plan. */
export function waitsForClientApproval(
  post: { createdAt: Date; approvalStep: string | null },
  clientApprovalSince: Date | null | undefined
): boolean {
  return (
    Boolean(clientApprovalSince) &&
    post.approvalStep !== 'APPROVED' &&
    post.createdAt >= clientApprovalSince!
  );
}

/** Which of these clients approve their posts, by client id. */
export async function findApprovingClients(
  organizationId: string,
  customerIds: readonly (string | null)[]
): Promise<Map<string, ApprovingClient>> {
  const ids = [...new Set(customerIds)].filter((id): id is string => id !== null);
  if (ids.length === 0) return new Map();
  const rows = await prisma.socialCustomer.findMany({
    where: { organizationId, id: { in: ids }, clientApprovalSince: { not: null } },
    select: { id: true, name: true },
  });
  return new Map(rows.map((row) => [row.id, row]));
}

/** The client that has to approve one post, or null. A post for several clients has no single yes. */
export function approvingClientOf(
  customerIds: readonly (string | null)[],
  approving: ReadonlyMap<string, ApprovingClient>
): ApprovingClient | null {
  const owners = [...new Set(customerIds)];
  const client = owners.flatMap((id) => approving.get(id ?? '') ?? [])[0];
  if (!client) return null;
  if (owners.length > 1) {
    throw new HttpError(
      400,
      `${client.name} approves posts before they go out, so this post cannot be shared with channels of another client. Make a separate post for each client.`
    );
  }
  return client;
}

/** Someone at the client can open the portal and decide. */
export async function hasActiveLogin(organizationId: string, customerId: string): Promise<boolean> {
  const count = await prisma.clientApprover.count({
    where: { organizationId, customerId, disabledAt: null },
  });
  return count > 0;
}

/** Without a login nobody could ever answer, so the post would wait forever. */
export async function assertActiveLogin(
  organizationId: string,
  client: ApprovingClient
): Promise<void> {
  if (await hasActiveLogin(organizationId, client.id)) return;
  throw new HttpError(
    400,
    `${client.name} has no active portal login, so nobody could approve this post. Add one in Clients → Portal access first, or turn off client approval in the client's portal settings.`
  );
}

/** The same "please approve" alert as the Send to client button. Once per batch, never blocks. */
export function alertClient(organizationId: string, customerId: string): void {
  void import('../portal/portal-approval-alert.service')
    .then(({ portalApprovalAlertService }) =>
      portalApprovalAlertService.notifyClientApprovalNeeded(organizationId, customerId)
    )
    .catch((error) => console.error('[approvals] client portal alert failed', error));
}

/** The same alert for one document, only after a person pressed Send. Never blocks. */
export function alertClientDocument(
  organizationId: string,
  customerId: string,
  document: { id: string; title: string; newVersion: boolean }
): void {
  void import('../portal/portal-approval-alert.service')
    .then(({ portalApprovalAlertService }) =>
      portalApprovalAlertService.emailDocument(organizationId, customerId, document)
    )
    .catch((error) => console.error('[documents] client portal alert failed', error));
}
