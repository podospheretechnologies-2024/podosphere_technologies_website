import { createHash } from 'node:crypto';

/** To follow one call through the log. Meta's own id holds the phone number of the person. */
export const callTag = (metaCallId: string): string =>
  createHash('sha256').update(metaCallId).digest('hex').slice(0, 10);
