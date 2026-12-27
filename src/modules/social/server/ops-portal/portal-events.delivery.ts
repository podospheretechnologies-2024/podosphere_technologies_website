import 'server-only';
import { decrypt } from '@/shared/lib/crypto';
import { allowPrivatePortalUrl } from '@/shared/lib/env';
import { buildSignature } from '@/shared/lib/podo-signature';
import { prisma } from '@/shared/lib/prisma';
import { fetchPublicUrl } from '@/shared/server/public-fetch';
import { leadEventBody } from './lead-event';
import type { DeliverPortalEventJobData } from './portal-events.queue';

export const PORTAL_WEBHOOK_PATH = '/api/integrations/podo-social/webhook';
const TIMEOUT_MS = 10_000;

/** Runs in the worker. Anything but 2xx throws so the queue retries. */
export async function deliverPortalEvent(
  job: DeliverPortalEventJobData
): Promise<{ status: number } | 'skipped'> {
  const { organizationId, eventId } = job;
  const link = await prisma.socialOpsPortalLink.findUnique({ where: { organizationId } });
  if (!link || link.status !== 'active') return 'skipped';
  const body = 'lead' in job ? await leadEventBody(job, link) : job.body;
  if (!body) return 'skipped';

  const record = (data: { lastEventAt?: Date; lastError: string | null }) =>
    prisma.socialOpsPortalLink.updateMany({ where: { organizationId }, data });

  let status: number;
  try {
    const { response } = await fetchPublicUrl(`${link.portalBaseUrl}${PORTAL_WEBHOOK_PATH}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Podo-Org-Id': organizationId,
        'X-Podo-Event-Id': eventId,
        'X-Podo-Signature': buildSignature(decrypt(link.webhookSecret), body),
      },
      body,
      maxRedirects: 0,
      allowPrivate: allowPrivatePortalUrl(),
      timeoutMs: TIMEOUT_MS,
    });
    status = response.status;
    await response.body?.cancel();
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not reach the portal';
    await record({ lastError: message.slice(0, 500) });
    throw error;
  }

  if (status < 200 || status >= 300) {
    const message = `Portal answered with HTTP ${status}`;
    await record({ lastError: message });
    throw new Error(message);
  }
  await record({ lastEventAt: new Date(), lastError: null });
  return { status };
}
