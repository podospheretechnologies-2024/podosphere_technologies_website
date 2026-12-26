import type { SourceState } from '../../types/insights';

/** Which of the five states a source is in. Order matters: a broken login outranks missing rows. */
export function sourceState(input: {
  hidden?: boolean;
  connected: boolean;
  error: boolean;
  hasRows: boolean;
}): SourceState {
  if (input.hidden) return 'hidden';
  if (!input.connected) return 'not_connected';
  if (input.error) return 'error';
  return input.hasRows ? 'ok' : 'no_data';
}
