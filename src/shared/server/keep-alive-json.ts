import 'server-only';
import { errorResponse } from './http-error';

const INTERVAL_MS = 15_000;

/**
 * JSON for work that can take longer than the web server in front waits for a sign of life (nginx: 60
 * seconds, then a 504 for an answer that was already paid for). Quick work gets an ordinary response.
 * Slow work gets a space every 15 seconds, which JSON ignores, and then its answer. Its status is
 * 200 by then, so an error is only in the body: `{ error }`.
 */
export async function keepAliveJson(work: Promise<unknown>): Promise<Response> {
  const answer = work.then((data) => Response.json(data), errorResponse);
  let timer: NodeJS.Timeout | undefined;
  const slow = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), INTERVAL_MS);
  });
  const quick = await Promise.race([answer, slow]);
  clearTimeout(timer);
  if (quick) return quick;

  const encoder = new TextEncoder();
  let beat: NodeJS.Timeout | undefined;
  let open = true;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(' '));
      beat = setInterval(() => controller.enqueue(encoder.encode(' ')), INTERVAL_MS);
      void answer
        .then((response) => response.text())
        .then((text) => {
          clearInterval(beat);
          if (!open) return;
          controller.enqueue(encoder.encode(text));
          controller.close();
        });
    },
    cancel() {
      open = false;
      clearInterval(beat);
    },
  });
  return new Response(body, {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}
