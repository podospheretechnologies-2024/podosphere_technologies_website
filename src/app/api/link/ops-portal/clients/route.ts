import { opsLinkService } from '@/modules/ops-link/server/ops-link.service';
import { upsertLinkedClientSchema } from '@/modules/ops-link/server/ops-link.schema';
import { errorResponse, HttpError } from '@/shared/server/http-error';

/** Operations Portal → Podo Social (signed). Lists Podo Social clients not yet linked to a portal client. */
export async function GET(request: Request) {
  try {
    const organizationId = await opsLinkService.verifyServerCall(request, '');
    const clients = await opsLinkService.listUnlinkedClients(organizationId);
    return Response.json({ clients });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Operations Portal → Podo Social (signed). Links a portal client, creating the Podo Social client if needed. */
export async function POST(request: Request) {
  try {
    const rawBody = await request.text();
    const organizationId = await opsLinkService.verifyServerCall(request, rawBody);
    let json: unknown;
    try {
      json = JSON.parse(rawBody || '{}');
    } catch {
      throw new HttpError(400, 'Body must be JSON');
    }
    const body = upsertLinkedClientSchema.parse(json);
    const result = await opsLinkService.upsertLinkedClient(organizationId, body);
    return Response.json(result, { status: result.created ? 201 : 200 });
  } catch (error) {
    return errorResponse(error);
  }
}
