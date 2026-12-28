import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { postHelperService } from '@/modules/social/server/ai/post-helper.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

const askSchema = z.object({ group: z.string().min(1).max(191) });

/** Puts a post at the front of the next work file. */
export async function POST(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    await postHelperService.ask(scope, askSchema.parse(await request.json()).group);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
