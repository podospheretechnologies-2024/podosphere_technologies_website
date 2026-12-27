import type { NextRequest } from 'next/server';
import { decideDocumentSchema } from '@/modules/social/server/documents/document.schema';
import { portalDocumentService } from '@/modules/social/server/documents/portal-document.service';
import { requirePortalTab } from '@/modules/social/server/portal/portal-guard';
import { errorResponse } from '@/shared/server/http-error';

type Context = RouteContext<'/api/portal/documents/[documentId]'>;

/** The client approves the version they have open, or asks for a change. */
export async function POST(request: NextRequest, ctx: Context) {
  try {
    const session = await requirePortalTab('content', 'act');
    const { documentId } = await ctx.params;
    const body = decideDocumentSchema.parse(await request.json());
    return Response.json({
      document: await portalDocumentService.decide(session, documentId, body),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
