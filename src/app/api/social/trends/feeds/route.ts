import type { NextRequest } from 'next/server';
import {
  addTrendFeedSchema,
  trendFeedService,
} from '@/modules/social/server/trends/trend-feed.service';
import { requireRole } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

/** Feeds belong to the whole workspace, so only an owner or admin sees and changes them. */
export async function GET() {
  try {
    const { organization } = await requireRole('ADMIN');
    return Response.json(await trendFeedService.list(organization.id));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const { organization } = await requireRole('ADMIN');
    await trendFeedService.add(organization.id, addTrendFeedSchema.parse(await request.json()));
    return Response.json(await trendFeedService.list(organization.id), { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
