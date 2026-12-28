import type { NextRequest } from 'next/server';
import { documentFileResponse } from '@/modules/social/server/documents/document-file';
import { portalDocumentService } from '@/modules/social/server/documents/portal-document.service';
import { requirePortalTab } from '@/modules/social/server/portal/portal-guard';
import { errorResponse } from '@/shared/server/http-error';

type Context = RouteContext<'/api/portal/documents/[documentId]/versions/[versionId]/file'>;

/** The PDF itself, only a version that was sent to this client. */
export async function GET(_request: NextRequest, ctx: Context) {
  try {
    const session = await requirePortalTab('content', 'view');
    const { documentId, versionId } = await ctx.params;
    return await documentFileResponse(
      await portalDocumentService.file(session, documentId, versionId)
    );
  } catch (error) {
    return errorResponse(error);
  }
}
