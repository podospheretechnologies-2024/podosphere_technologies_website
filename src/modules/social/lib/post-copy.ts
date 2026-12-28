import dayjs from 'dayjs';
import type { PostGroup } from '../types/post';

/**
 * A new post with the channels, texts, media, first comment and tags of another one. Everything
 * that belongs to the other post's own life stays behind: its approval, the client's notes, its
 * repeat and its time slot, so that the copy is never a second post at the same moment. An empty
 * `publishDate` leaves the date for the user to choose.
 */
export function copyOfPost(original: PostGroup, now: Date = new Date()): PostGroup {
  return {
    ...original,
    group: '',
    state: 'draft',
    approvalStep: null,
    agreed: false,
    clientNotes: [],
    recurrence: null,
    publishDate: mayRepeat(original) ? '' : copyDate(original.publishDate, now),
  };
}

/**
 * Any day picked for the copy could be a run of the series, so the user picks it. A run that went
 * out no longer says that it repeats: the series has moved on to the next one.
 */
function mayRepeat({ recurrence, state }: PostGroup): boolean {
  return recurrence !== null || state === 'published' || state === 'error';
}

/** The same time of day, on the first day that is after both the original and now. */
function copyDate(original: string, now: Date): string {
  const planned = dayjs(original);
  const after = planned.isAfter(now) ? planned : dayjs(now);
  const slot = after.hour(planned.hour()).minute(planned.minute()).second(0).millisecond(0);
  return (slot.isAfter(after) ? slot : slot.add(1, 'day')).toISOString();
}
