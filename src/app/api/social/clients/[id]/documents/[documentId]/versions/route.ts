import type { NextRequest } from 'next/server';
import { readChatUpload } from '@/modules/social/server/client-chat/chat-upload-request';
import { documentService } from '@/modules/social/server/documents/document.service';
import { DRAFT_WORK } from '@/modules/social/server/posts/post-access';
import { requireClient } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

type Context = RouteContext<'/api/social/clients/[id]/documents/[documentId]/versions'>;

/** A new version of the PDF. The client keeps the one they have until this one is sent. */
export async function POST(request: NextRequest, ctx: Context) {
  try {
    const { id, documentId } = await ctx.params;
    const access = await requireClient(id, DRAFT_WORK);
    const document = await documentService.addVersion(
      access,
      id,
      documentId,
      readChatUpload(request)
    );
    return Response.json({ document }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
