import type { NextRequest } from 'next/server';
import { AI_TEAM_MAX_FILE_BYTES } from '@/modules/social/config/ai-team';
import { loadTeamClient } from '@/modules/social/server/ai-team/team.service';
import { teamRunService } from '@/modules/social/server/ai-team/team-run.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse, HttpError } from '@/shared/server/http-error';

/** Work for an assistant outside the app can hold parts of the client's chat. */
async function workClient(request: NextRequest) {
  const client = request.nextUrl.searchParams.get('client') ?? undefined;
  await getClientScope('inbox', client);
  return loadTeamClient(await getClientScope('draft', client));
}

/** Everything that waits for an answer, as a file for an assistant outside the app. */
export async function GET(request: NextRequest) {
  try {
    const work = await teamRunService.work(await workClient(request));
    return new Response(JSON.stringify(work, null, 2), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="podo-ai-team-work-${work.made_at.slice(0, 10)}.json"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

/** The answers file. It goes through the same checks as an answer of the AI; no post changes. */
export async function POST(request: NextRequest) {
  try {
    const client = await workClient(request);
    if (Number(request.headers.get('content-length') ?? 0) > AI_TEAM_MAX_FILE_BYTES) {
      throw new HttpError(413, 'The file is larger than 2 MB.');
    }
    return Response.json(await teamRunService.applyAnswers(client, await request.text()));
  } catch (error) {
    return errorResponse(error);
  }
}
