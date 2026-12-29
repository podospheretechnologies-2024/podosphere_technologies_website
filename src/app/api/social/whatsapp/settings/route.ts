import type { NextRequest } from 'next/server';
import { whatsappOnboardingService } from '@/modules/social/server/whatsapp/whatsapp-growth.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Saved numbers. `?fresh=1` asks Meta again. */
export async function GET(request: NextRequest) {
  try {
    const scope = await getClientScope('inbox');
    const fresh = request.nextUrl.searchParams.get('fresh') === '1';
    return Response.json(await whatsappOnboardingService.getAccountHealth(scope, { fresh }));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST() {
  try {
    const scope = await getClientScope('inbox');
    return Response.json(await whatsappOnboardingService.configureWebhooks(scope));
  } catch (error) {
    return errorResponse(error);
  }
}
