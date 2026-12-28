import 'server-only';
import { ZodError } from 'zod';
import type { SocialWebsiteVisitor } from '@/generated/prisma/client';
import { errorResponse, HttpError } from '@/shared/server/http-error';
import { errorKind, websitePublicService, type WebsiteChannel } from './website-public.service';

/**
 * Hindi takes three bytes per letter: a full message with a full transcript of the bot is about
 * 25 KB.
 */
const BODY_MAX_BYTES = 32 * 1024;

const tooLarge = () => new HttpError(413, 'The message is too large');

/** Reads a JSON body without ever holding more than the limit in memory. */
export async function readBody(request: Request): Promise<unknown> {
  if (Number(request.headers.get('content-length')) > BODY_MAX_BYTES) throw tooLarge();
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let part = await reader?.read(); part && !part.done; part = await reader?.read()) {
    size += part.value.byteLength;
    if (size > BODY_MAX_BYTES) {
      await reader?.cancel();
      throw tooLarge();
    }
    chunks.push(part.value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'The body is not valid JSON');
  }
}

/**
 * Every public call goes through here: the caller is checked before anything else is read, and no
 * answer is ever cached.
 */
export async function withWebsiteChannel(
  request: Request,
  run: (channel: WebsiteChannel) => Promise<Response>,
  evenOff = false
): Promise<Response> {
  let response: Response;
  try {
    response = await run(await websitePublicService.channelFromRequest(request, evenOff));
  } catch (error) {
    if (error instanceof HttpError || error instanceof ZodError) {
      response = errorResponse(error);
    } else {
      console.error(`[website-chat] request failed: ${errorKind(error)}`);
      response = Response.json({ error: 'Something went wrong' }, { status: 500 });
    }
  }
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

/** The same for one conversation: its id and its token are checked before the body is read. */
export function withVisitor(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
  run: (channel: WebsiteChannel, visitor: SocialWebsiteVisitor) => Promise<Response>
): Promise<Response> {
  return withWebsiteChannel(
    request,
    async (channel) => {
      const { id } = await params;
      return run(channel, await websitePublicService.visitorFromRequest(channel, id, request));
    },
    true
  );
}
