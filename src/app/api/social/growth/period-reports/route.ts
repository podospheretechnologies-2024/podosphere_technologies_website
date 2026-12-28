import type { NextRequest } from 'next/server';
import {
  periodReportMakeSchema,
  periodReportSettingsSchema,
} from '@/modules/social/server/growth/period-report.schema';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { periodReportsService } from '@/modules/social/server/growth/period-report.service';
import { errorResponse } from '@/shared/server/http-error';

/** Daily and weekly reports of the selected client. They hold ad numbers, so "View ads" is needed. */
export async function GET() {
  try {
    const { gc, canReview } = await growthRequest('reports', { ads: true });
    return Response.json(await periodReportsService.list(gc, canReview));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Makes a report from saved numbers as a draft. Sends nothing. */
export async function POST(request: NextRequest) {
  try {
    const { gc } = await growthRequest('reports', { ads: true });
    const { kind, day } = periodReportMakeSchema.parse(await request.json());
    return Response.json(await periodReportsService.make(gc, kind, day ?? null), { status: 201 });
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
