import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { instagramGrid } from '@/modules/social/server/posts/instagram-grid.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

const querySchema = z.object({ channel: z.string().min(1, 'Choose an Instagram channel').max(64) });

// The Instagram profile of one channel, with the posts that are still to come.
export async function GET(request: NextRequest) {
  try {
    const scope = await getClientScope('view');
    const { channel } = querySchema.parse(Object.fromEntries(request.nextUrl.searchParams));
    return Response.json(await instagramGrid(scope, channel));
  } catch (error) {
    return errorResponse(error);
  }
}
