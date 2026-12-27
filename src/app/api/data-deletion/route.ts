import { z } from 'zod';
import { deletionRequestService } from '@/modules/social/server/integrations/deletion-request.service';
import { prisma } from '@/shared/lib/prisma';
import { getServerEnv } from '@/shared/lib/env';
import { clientIp } from '@/shared/server/client-ip';
import { errorResponse, HttpError } from '@/shared/server/http-error';
import { assertRateLimit, emailRateKey } from '@/shared/server/rate-limit';

const bodySchema = z.object({
  email: z
    .email('Enter a valid email')
    .max(191)
    .transform((value) => value.toLowerCase()),
  workspaceName: z.string().trim().min(1).max(191).optional(),
});

/**
 * Public form on /data-deletion: records the request only. An owner or admin of the workspace
 * confirms or declines it in Settings. Every visitor gets the same answer.
 * Meta's signed callback remains POST /api/meta/data-deletion.
 */
export async function POST(request: Request) {
  try {
    const json = await request.json().catch(() => null);
    const body = bodySchema.parse(json);

    const tooMany = 'Too many requests. Try again in a few minutes.';
    await assertRateLimit(`data-deletion:${emailRateKey(body.email)}`, tooMany);
    const ip = clientIp(request.headers);
    if (ip) await assertRateLimit(`data-deletion:ip:${ip}`, tooMany);

    const confirmationCode = await deletionRequestService.receive(body);

    const { APP_URL } = getServerEnv();
    return Response.json(
      {
        confirmation_code: confirmationCode,
        url: `${APP_URL}/data-deletion?code=${confirmationCode}`,
        status: 'received',
      },
      { status: 201 }
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/** Lookup status by confirmation code (also used when Meta redirects to /data-deletion?code=). */
export async function GET(request: Request) {
  try {
    const code = new URL(request.url).searchParams.get('code')?.trim();
    if (!code) {
      throw new HttpError(400, 'Missing confirmation code');
    }
    const row = await prisma.dataDeletionRequest.findUnique({
      where: { confirmationCode: code },
      select: {
        confirmationCode: true,
        status: true,
        createdAt: true,
        completedAt: true,
      },
    });
    if (!row) {
      throw new HttpError(404, 'No deletion request found for that code');
    }
    return Response.json({
      confirmation_code: row.confirmationCode,
      status: row.status,
      created_at: row.createdAt.toISOString(),
      completed_at: row.completedAt?.toISOString() ?? null,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
