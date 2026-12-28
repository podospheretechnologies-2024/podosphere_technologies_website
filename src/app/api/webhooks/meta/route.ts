import type { NextRequest } from 'next/server';
import { whatsappWebhookService } from '@/modules/social/server/whatsapp/whatsapp-webhook.service';
import { inboxService } from '@/modules/social/server/inbox/inbox.service';
import { readableForInbox } from '@/modules/social/server/meta-events/meta-event.parse';
import { queueMetaEvents } from '@/modules/social/server/meta-events/meta-event.queue';
import { metaEventService } from '@/modules/social/server/meta-events/meta-event.service';
import { errorResponse } from '@/shared/server/http-error';

/**
 * Meta Page + Instagram webhooks (App Review).
 *
 * Configure in Meta App Dashboard (or POST /api/social/meta/webhooks):
 * - object `page` fields: feed, messages, leadgen, and the extra ones → callback this URL
 * - object `instagram` fields: comments, messages, and the extra ones → callback this URL
 * - object `ad_account` → callback this URL
 * - Per Page: Graph `POST /{page-id}/subscribed_apps` with subscribed_fields
 * The field lists are in meta-webhook-subscribe.ts.
 *
 * WhatsApp Cloud API uses /api/webhooks/whatsapp instead.
 */
export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    const challenge = whatsappWebhookService.verify(
      params.get('hub.mode'),
      params.get('hub.verify_token'),
      params.get('hub.challenge')
    );
    return new Response(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();
    whatsappWebhookService.assertSignature(rawBody, request.headers.get('x-hub-signature-256'));
    let payload: unknown;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return Response.json({ ok: true, stored: 0 });
    }

    // Everything else Meta sends (mentions, ratings, ad notices...) is saved first and handled later.
    const events = await metaEventService.record(payload);
    // ingestPageWebhook accepts object=page | object=instagram (messages, feed/comments, leadgen).
    const result = await ingest(payload);
    // After the inbox, so a chat that an ad started exists by then.
    if (events.open > 0) void queueMetaEvents();
    return Response.json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * Meta repeats a delivery we answer with an error and stops sending after too many, so a shape the
 * inbox cannot read counts as done. Anything else, such as a database that is down, still fails.
 */
async function ingest(payload: unknown): Promise<{ stored: number }> {
  try {
    return await inboxService.ingestPageWebhook(readableForInbox(payload));
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    console.error('[meta] unreadable webhook skipped', error);
    return { stored: 0 };
  }
}
