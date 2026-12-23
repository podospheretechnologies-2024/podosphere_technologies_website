import 'server-only';
import type { NextRequest } from 'next/server';
import { ZodError } from 'zod';
import { HttpError } from '@/shared/server/http-error';
import { withApiKey, type ApiPermission } from '../api-clients/api-client.service';

export interface OpsContext {
  organizationId: string;
  apiClientId: string;
}

/** Errors carry `message` (integration contract) and `error` (the shape the rest of Social uses). */
export function opsErrorResponse(error: unknown): Response {
  const reply = (status: number, message: string) =>
    Response.json({ message, error: message }, { status });

  if (error instanceof HttpError) return reply(error.status, error.message);
  if (error instanceof ZodError) {
    return reply(400, error.issues.map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`).join(', '));
  }
  console.error('[ops-portal]', error);
  return reply(500, 'Something went wrong');
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, 'Body must be valid JSON');
  }
}

/** `withApiKey` for `/api/v1/ops/*`: only organization-wide keys get in. */
export async function withOpsKey(
  permission: Extract<ApiPermission, 'ops:sync' | 'sso:issue'>,
  request: NextRequest,
  handler: (ctx: OpsContext) => Promise<Response>
): Promise<Response> {
  try {
    return await withApiKey(permission, request, async ({ organizationId, scope, apiClientId }) => {
      if (scope.customerIds !== 'all') {
        throw new HttpError(403, 'This endpoint needs an organization-wide API key');
      }
      return handler({ organizationId, apiClientId });
    });
  } catch (error) {
    return opsErrorResponse(error);
  }
}
