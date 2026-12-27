import dayjs from 'dayjs';
import type { PostGroup } from '../types/post';

/**
 * A new draft with the same channels, text, media, first comment and tags. What belongs to the
 * original stays there: its review, the client's notes and its repeats. The copy is planned one
 * day later, or for the next hour when that has passed.
 */
export function copyOfPost(original: PostGroup, now: Date = new Date()): PostGroup {
  const nextDay = dayjs(original.publishDate).add(1, 'day');
  const publishDate = nextDay.isAfter(now) ? nextDay : dayjs(now).add(1, 'hour').startOf('hour');
  return {
    ...original,
    group: '',
    state: 'draft',
    approvalStep: null,
    agreed: false,
    publishDate: publishDate.toISOString(),
    recurrence: null,
    clientNotes: [],
  };
}
