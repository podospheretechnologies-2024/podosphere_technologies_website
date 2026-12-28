import 'server-only';
import { HttpError } from '@/shared/server/http-error';

interface Job {
  run: () => Promise<void>;
  drop: () => void;
  signal?: AbortSignal;
}

/**
 * One picture at a time, its photo included: each needs a lot of memory for a second, and the
 * server is small. Pictures of a save go ahead of previews.
 */
const saves: Job[] = [];
const previews: Job[] = [];
let isRunning = false;

/** Nobody waits for the picture any more. 499 is the usual code for a request that was closed. */
export function assertWanted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new HttpError(499, 'Cancelled');
}

async function work(): Promise<void> {
  if (isRunning) return;
  isRunning = true;
  for (let job = saves.shift() ?? previews.shift(); job; job = saves.shift() ?? previews.shift()) {
    job.signal?.removeEventListener('abort', job.drop);
    await job.run();
  }
  isRunning = false;
}

export function queuePicture<T>(
  draw: () => Promise<T>,
  { isPreview = false, signal }: { isPreview?: boolean; signal?: AbortSignal } = {}
): Promise<T> {
  const waiting = isPreview ? previews : saves;
  return new Promise<T>((resolve, reject) => {
    const start = async () => {
      assertWanted(signal);
      return draw();
    };
    const job: Job = {
      signal,
      run: () => start().then(resolve, reject),
      // A cancelled one leaves the line at once and does not wait for its turn.
      drop: () => {
        const place = waiting.indexOf(job);
        if (place >= 0) waiting.splice(place, 1);
        reject(new HttpError(499, 'Cancelled'));
      },
    };
    signal?.addEventListener('abort', job.drop, { once: true });
    waiting.push(job);
    void work();
  });
}
