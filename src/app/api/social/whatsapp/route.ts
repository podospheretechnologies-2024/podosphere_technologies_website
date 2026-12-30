import type { NextRequest } from 'next/server';
import { whatsappService } from '@/modules/social/server/whatsapp/whatsapp.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

// The business number's status and its message templates, as saved. `?fresh=1` asks Meta again.
export async function GET(request: NextRequest) {
  try {
    const scope = await getClientScope('inbox');
    const fresh = request.nextUrl.searchParams.get('fresh') === '1';
    if (!(await whatsappService.isConfiguredForScope(scope))) {
      return Response.json({
        configured: false,
        number: null,
        templates: [],
        templatesAvailable: false,
        saved: null,
      });
    }
    return Response.json(await whatsappService.overview(scope, { fresh }));
  } catch (error) {
    return errorResponse(error);
  }
}
