import type { NextRequest } from 'next/server';
import { errorResponse } from '@/shared/server/http-error';
import { searchCreatorsSchema } from '@/modules/social/server/creators/creators.schema';
import { creatorsService } from '@/modules/social/server/creators/creators.service';
import { growthRequest } from '@/modules/social/server/growth/growth-http';

/** "Add existing creator": names and profiles of the whole agency, nothing else. ?q= */
export async function GET(request: NextRequest) {
  try {
    const { gc } = await growthRequest('draft');
    const { q } = searchCreatorsSchema.parse(Object.fromEntries(new URL(request.url).searchParams));
    return Response.json({ creators: await creatorsService.search(gc.organizationId, q) });
  } catch (error) {
    return errorResponse(error);
  }
}
