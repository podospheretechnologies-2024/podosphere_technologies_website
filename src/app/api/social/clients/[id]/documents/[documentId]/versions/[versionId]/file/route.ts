import type { NextRequest } from 'next/server';
import { documentFileResponse } from '@/modules/social/server/documents/document-file';
import { documentService } from '@/modules/social/server/documents/document.service';
import { requireClient } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

type Context =
  RouteContext<'/api/social/clients/[id]/documents/[documentId]/versions/[versionId]/file'>;

/** The PDF itself, for team members who see this client. */
export async function GET(_request: NextRequest, ctx: Context) {
  try {
    const { id, documentId, versionId } = await ctx.params;
    const access = await requireClient(id, 'view');
    return await documentFileResponse(
      await documentService.file(access, id, documentId, versionId)
    );
  } catch (error) {
    return errorResponse(error);
  }
}
