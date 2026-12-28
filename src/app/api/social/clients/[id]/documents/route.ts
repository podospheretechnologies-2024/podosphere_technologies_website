import type { NextRequest } from 'next/server';
import { readChatUpload } from '@/modules/social/server/client-chat/chat-upload-request';
import { readNewDocument } from '@/modules/social/server/documents/document.schema';
import { documentService } from '@/modules/social/server/documents/document.service';
import { DRAFT_WORK } from '@/modules/social/server/posts/post-access';
import { requireClient } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

type Context = RouteContext<'/api/social/clients/[id]/documents'>;

/** Documents of one client, with every version, for the team. */
export async function GET(_request: NextRequest, ctx: Context) {
  try {
    const { id } = await ctx.params;
    const access = await requireClient(id, 'view');
    return Response.json(await documentService.list(access, id));
  } catch (error) {
    return errorResponse(error);
  }
}

/** A new document. The PDF is the body; it stays inside the agency until somebody sends it. */
export async function POST(request: NextRequest, ctx: Context) {
  try {
    const { id } = await ctx.params;
    const access = await requireClient(id, DRAFT_WORK);
    const document = await documentService.create(
      access,
      id,
      readNewDocument(request),
      readChatUpload(request)
    );
    return Response.json({ document }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
