import type { NextRequest } from 'next/server';
import { aiMediaRequest } from '@/modules/social/server/ai-media/ai-media-request';
import { aiConsentService } from '@/modules/social/server/ai-media/ai-consent.service';
import { consentDetailsSchema } from '@/modules/social/server/ai-media/ai-media.schema';
import { errorResponse } from '@/shared/server/http-error';

function header(request: NextRequest, name: string): string {
  return decodeURIComponent(request.headers.get(name) ?? '');
}

/** The recording as the request body, its details in headers. */
export async function POST(request: NextRequest) {
  try {
    const { client, access } = await aiMediaRequest(request);
    const details = consentDetailsSchema.parse({
      personName: header(request, 'x-person-name'),
      purpose: header(request, 'x-purpose'),
      adult: header(request, 'x-adult'),
    });
    await aiConsentService.add(client, access.user.id, details, request.body);
    return Response.json({ ok: true }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
