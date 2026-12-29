import type { NextRequest } from 'next/server';
import {
  aiSettingsInputSchema,
  aiSettingsService,
} from '@/modules/social/server/ai/ai-settings.service';
import { requireRole } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

// Verify a provider + key + model with one tiny live call, without saving anything. Admin-only.
export async function POST(request: NextRequest) {
  try {
    await requireRole('ADMIN');
    const scope = await getClientScope('view');
    const body = aiSettingsInputSchema.parse(await request.json());
    return Response.json(await aiSettingsService.test(scope, body));
  } catch (error) {
    return errorResponse(error);
  }
}
