import { ApiError } from '@/shared/lib/fetcher';

/** The server refused a change, because it was made to an older version. */
export const isClash = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 409;

/**
 * The version a change is made to. Somebody else may save in between: what they saved is taken only
 * after the server said so and the person has it on screen, else their work would be lost unseen.
 */
export function editBase<T extends Record<string, string>>(
  started: T,
  savedNow: T,
  isRefused: boolean
): { base: T; isNewer: boolean } {
  const isNewer =
    isRefused && Object.entries(started).some(([key, value]) => savedNow[key] !== value);
  return { base: isNewer ? savedNow : started, isNewer };
}
