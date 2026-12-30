import type { NextRequest } from 'next/server';
import { podoCrmChatsService } from '@/modules/social/server/podocrm/podocrm-chats.service';
import { errorResponse } from '@/shared/server/http-error';

/** A delivery status of a message that the linked number sent, from PodoCRM. Signed with the pairing's secret. */
export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();
    const signature = request.headers.get('x-podo-signature');
    return Response.json({
      ok: true,
      ...(await podoCrmChatsService.receiveStatus(rawBody, signature)),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
