import type { NextRequest } from 'next/server';
import { loadTeamClient } from '@/modules/social/server/ai-team/team.service';
import { readChatUpload } from '@/modules/social/server/client-chat/chat-upload-request';
import { sourceService } from '@/modules/social/server/research/source.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Adds the text of a file. The file is the body and is not kept. */
export async function POST(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const { user } = await getAccess();
    const client = await loadTeamClient(scope);
    await sourceService.addFile(client, readChatUpload(request), user.id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
