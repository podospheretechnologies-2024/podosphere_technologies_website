import type { OptionLine } from '../config/channel-options';
import type { PortalPostContent, PortalPostMedia } from '../types/portal-content';
import type { ChangedMedia, PostChannelChange, PostChanges } from '../types/post-changes';
import type { ClientNote } from './client-notes';
import { channelNames } from './portal-calendar';

/** One version of a post, as far as a client sees it. */
export interface PostVersionView {
  date: string;
  channels: (PortalPostContent & {
    /** The connected account. */
    id: string;
    provider: string;
    name: string;
    comments: PortalPostContent[];
    /** The channel's extra fields, in words. */
    details: OptionLine[];
  })[];
}

type Channel = PostVersionView['channels'][number];

const sameFile = (a?: PortalPostMedia, b?: PortalPostMedia) => a?.url === b?.url;

/** All files of a post go out in one format, see `withPostFormat`. */
function changedFormat([before]: PortalPostMedia[], [now]: PortalPostMedia[]) {
  return before && now && before.format !== now.format
    ? { before: before.format, now: now.format }
    : undefined;
}

function changedMedia(before: PortalPostMedia[], now: PortalPostMedia[]) {
  if (before.length === now.length && before.every((file, at) => sameFile(file, now[at]))) return;
  const has = (list: PortalPostMedia[], file: PortalPostMedia) =>
    list.some((other) => sameFile(other, file));
  return {
    before: before.map((file): ChangedMedia => (has(now, file) ? file : { ...file, mark: 'gone' })),
    now: now.map((file, at): ChangedMedia => {
      if (!has(before, file)) return { ...file, mark: 'new' };
      return sameFile(before[at], file) ? file : { ...file, mark: 'moved' };
    }),
  };
}

const commentsKey = (channel: Channel) =>
  JSON.stringify(
    channel.comments.map(({ text, media }) => [text.trim(), media.map((file) => file.url)])
  );

function commentLines(channel: Channel): string[] {
  return channel.comments.map(({ text, media }) =>
    [text.trim(), media.length > 0 && `(${media.length} ${media.length === 1 ? 'file' : 'files'})`]
      .filter(Boolean)
      .join(' ')
  );
}

function changeOf(before: Channel, now: Channel): Omit<PostChannelChange, 'channels'> | null {
  const media = changedMedia(before.media, now.media);
  const format = changedFormat(before.media, now.media);
  const change = {
    ...(before.text.trim() !== now.text.trim()
      ? { text: { before: before.text, now: now.text } }
      : {}),
    ...(format ? { format } : {}),
    ...(media ? { media } : {}),
    ...(JSON.stringify(before.details) !== JSON.stringify(now.details)
      ? { details: { before: before.details, now: now.details } }
      : {}),
    ...(commentsKey(before) !== commentsKey(now)
      ? { comments: { before: commentLines(before), now: commentLines(now) } }
      : {}),
  };
  return Object.keys(change).length > 0 ? change : null;
}

/** The two versions side by side: only what is different, once per change. */
export function comparePostVersions(
  before: PostVersionView,
  now: PostVersionView,
  asked: ClientNote | null
): PostChanges {
  const old = new Map(before.channels.map((channel) => [channel.id, channel]));
  const kept = new Set(now.channels.map((channel) => channel.id));
  // The same text on every channel is one change for the reader.
  const groups = new Map<
    string,
    { channels: Channel[]; change: Omit<PostChannelChange, 'channels'> }
  >();
  for (const channel of now.channels) {
    const from = old.get(channel.id);
    const change = from && changeOf(from, channel);
    if (!change) continue;
    const key = JSON.stringify(change);
    groups.set(key, { change, channels: [...(groups.get(key)?.channels ?? []), channel] });
  }
  return {
    asked: asked
      ? { text: asked.text, at: asked.at, ...(asked.slide ? { slide: asked.slide } : {}) }
      : null,
    ...(before.date !== now.date ? { date: { before: before.date, now: now.date } } : {}),
    channels: [...groups.values()].map(({ channels, change }) => ({
      channels: channelNames(channels),
      ...change,
    })),
    added: now.channels.flatMap((channel) => (old.has(channel.id) ? [] : channelNames([channel]))),
    removed: before.channels.flatMap((channel) =>
      kept.has(channel.id) ? [] : channelNames([channel])
    ),
  };
}

export function hasChanges({ date, channels, added, removed }: PostChanges): boolean {
  return Boolean(date) || channels.length + added.length + removed.length > 0;
}
