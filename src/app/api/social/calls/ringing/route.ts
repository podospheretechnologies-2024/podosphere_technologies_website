import { whatsappCallService } from '@/modules/social/server/whatsapp/whatsapp-call.service';
import { errorResponse } from '@/shared/server/http-error';

/** Calls that ring on this person's screen. Without the audio connection: that comes with Answer. */
export async function GET() {
  try {
    return Response.json(await whatsappCallService.ringing());
  } catch (error) {
    return errorResponse(error);
  }
}
