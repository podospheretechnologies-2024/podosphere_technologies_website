import type { PostSaveType } from '../../../config/posts';

/** What has to be done before this post can be saved, or null. */
export function saveProblem({
  type,
  channels,
  date,
  unfinished,
  refused,
}: {
  type: PostSaveType;
  /** How many are selected. */
  channels: number;
  date: string;
  /** Things that were typed and are not in the post; saving would lose them without a word. */
  unfinished: Iterable<string>;
  /** Why a channel would refuse the post. A draft may wait with that. */
  refused: string | null;
}): string | null {
  if (channels === 0) return 'Select at least one channel';
  if (type !== 'now' && !date) return 'Pick a date and time';
  for (const problem of unfinished) return problem;
  return type === 'draft' ? null : refused;
}
