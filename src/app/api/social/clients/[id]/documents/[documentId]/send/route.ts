import type { NextRequest } from 'next/server';
import { sendDocumentSchema } from '@/modules/social/server/documents/document.schema';
import { documentService } from '@/modules/social/server/documents/document.service';
import { requireClient } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

type Context = RouteContext<'/api/social/clients/[id]/documents/[documentId]/send'>;

/** Sends the newest version to the client. Same right as sending a post to the client. */
export async function POST(request: NextRequest, ctx: Context) {
  try {
    const { id, documentId } = await ctx.params;
    const access = await requireClient(id, 'approve');
    const { versionId } = sendDocumentSchema.parse(await request.json());
    return Response.json({
      document: await documentService.sendToClient(access, id, documentId, versionId),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
