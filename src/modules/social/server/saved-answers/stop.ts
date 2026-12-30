/*
 * The worker stops within seconds, a read of Meta or Google can take minutes. So a read looks here
 * before each call: what is saved stays, and its lock is free again for the next worker.
 */

/** Not an error of the API: it is never saved as one. */
export class StoppedError extends Error {}

let stopping = false;

export const setStopping = (value: boolean) => {
  stopping = value;
};
export const isStopping = () => stopping;

export function goOnOrStop(): void {
  if (stopping) throw new StoppedError('The worker is being stopped.');
}
