import type { NextRequest } from 'next/server';
import { updateDocumentSchema } from '@/modules/social/server/documents/document.schema';
import { documentService } from '@/modules/social/server/documents/document.service';
import { DRAFT_WORK } from '@/modules/social/server/posts/post-access';
import { requireClient } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

type Context = RouteContext<'/api/social/clients/[id]/documents/[documentId]'>;

/** Title and kind. */
export async function PATCH(request: NextRequest, ctx: Context) {
  try {
    const { id, documentId } = await ctx.params;
    const access = await requireClient(id, DRAFT_WORK);
    const body = updateDocumentSchema.parse(await request.json());
    return Response.json({ document: await documentService.update(access, id, documentId, body) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(_request: NextRequest, ctx: Context) {
  try {
    const { id, documentId } = await ctx.params;
    const access = await requireClient(id, DRAFT_WORK);
    await documentService.remove(access, id, documentId);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
