/**
 * A failed post that may have gone out all the same: publishing was interrupted, or the platform
 * never confirmed it. The saved error is the only sign of that, so all of them hold these words.
 */
const MAY_BE_LIVE = 'may already be live';

export function mayBeLive(error: string | null | undefined): boolean {
  return error?.includes(MAY_BE_LIVE) ?? false;
}
