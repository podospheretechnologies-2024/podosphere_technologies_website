import type { NextRequest } from 'next/server';
import {
  periodReportMakeSchema,
  periodReportSettingsSchema,
} from '@/modules/social/server/growth/period-report.schema';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { periodReportsService } from '@/modules/social/server/growth/period-report.service';
import { errorResponse } from '@/shared/server/http-error';

/** The newest daily and weekly reports of the selected client, and the one in `?id=`. They hold ad numbers, so "View ads" is needed. */
export async function GET(request: NextRequest) {
  try {
    const { gc, canReview } = await growthRequest('reports', { ads: true });
    return Response.json(
      await periodReportsService.list(gc, canReview, request.nextUrl.searchParams.get('id'))
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/** Makes a report from saved numbers as a draft, or names the one that is there. Sends nothing. */
export async function POST(request: NextRequest) {
  try {
    const { gc } = await growthRequest('reports', { ads: true });
    const { kind, day, version } = periodReportMakeSchema.parse(await request.json());
    const res = await periodReportsService.make(gc, kind, day ?? null, version ?? null);
    return Response.json(res, { status: res.made ? 201 : 200 });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Switches the drafts that make themselves on or off. */
export async function PUT(request: NextRequest) {
  try {
    const { gc } = await growthRequest('approve', { ads: true });
    const input = periodReportSettingsSchema.parse(await request.json());
    return Response.json(await periodReportsService.saveSettings(gc, input));
  } catch (error) {
    return errorResponse(error);
  }
}
