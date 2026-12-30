import {
  instagramNames,
  type InstagramOptions,
  type InstagramTag,
} from '../../../../config/channel-options';
import {
  INSTAGRAM_ALT_TEXT_MAX_LENGTH,
  instagramOptionProblems,
} from '../../../../config/publish-rules/instagram';
import {
  BadBodyError,
  DisconnectError,
  NoAnswerError,
  RateLimitError,
  RefreshTokenError,
} from '../../core/provider.errors';
import type {
  PublishItem,
  PublishMedia,
  PublishTarget,
} from '../../core/social-provider.interface';

/* What the options of an Instagram post become in a request, and what happens when Meta says no. */

export type ContainerParams = Record<string, string | boolean | undefined>;

/** Good to have: a post without them is still the post that was approved. */
const EXTRAS = {
  user_tags: 'the tagged people',
  location_id: 'the location',
  alt_text: 'the alt text',
} as const;
export type InstagramExtras = Partial<Record<keyof typeof EXTRAS, string>>;

export interface OptionParams {
  /** Without these it would be another post, so when Instagram refuses them it does not go out. */
  fixed: ContainerParams;
  extras: InstagramExtras;
}

/** The Facebook Page an Instagram account belongs to, from the settings of the channel. */
export function ownPageId(settings: unknown): string | null {
  const id = (settings as { facebookPageId?: unknown } | null | undefined)?.facebookPageId;
  return typeof id === 'string' && id ? id : null;
}

function tagsParam(tags: readonly InstagramTag[], media: PublishMedia): string | undefined {
  const own = tags.filter((tag) => tag.mediaId === media.id);
  if (own.length === 0) return undefined;
  return JSON.stringify(
    own.map(({ username, x, y }) =>
      // Meta refuses a place on a video.
      media.type === 'video' || x === undefined || y === undefined
        ? { username }
        : { username, x, y }
    )
  );
}

function clean(extras: Record<keyof typeof EXTRAS, string | null | undefined>): InstagramExtras {
  return Object.fromEntries(Object.entries(extras).filter(([, value]) => value));
}

/** For what stands in the post itself: a single file, or the carousel around the slides. */
function postParams(
  { collaborators, locationId, trial }: InstagramOptions,
  pageId: string | null
): { fixed: ContainerParams; location: string | undefined } {
  return {
    fixed: {
      ...(collaborators?.length ? { collaborators: JSON.stringify(collaborators) } : {}),
      // A trial is not for the followers yet, so it says nothing about the feed.
      ...(trial
        ? {
            trial_params: JSON.stringify({ graduation_strategy: trial }),
            share_to_feed: undefined,
          }
        : {}),
    },
    location: locationId === pageId ? locationId : undefined,
  };
}

export function singleOptionParams(
  options: InstagramOptions = {},
  media: PublishMedia,
  pageId: string | null
): OptionParams {
  const isStory = media.format === 'story';
  const { fixed, location } = postParams(options, pageId);
  return {
    fixed,
    extras: clean({
      user_tags: tagsParam(options.userTags ?? [], media),
      location_id: location,
      alt_text: media.type === 'image' && !isStory ? media.alt?.trim() : null,
    }),
  };
}

export function slideExtras(options: InstagramOptions = {}, media: PublishMedia): InstagramExtras {
  if (media.type === 'video') return {};
  return clean({
    user_tags: tagsParam(options.userTags ?? [], media),
    location_id: null,
    alt_text: media.alt?.trim(),
  });
}

export function carouselOptionParams(
  options: InstagramOptions = {},
  pageId: string | null
): OptionParams {
  const { fixed, location } = postParams(options, pageId);
  return { fixed, extras: clean({ user_tags: null, location_id: location, alt_text: null }) };
}

/** Meta's codes for a field it does not take: "Invalid parameter" and "Invalid user id". */
const PARAMETER_CODES = new Set([100, 110]);

/**
 * Whether the same container without tags, location and alt text is worth a try. Meta has many codes
 * for a refusal, so this is every error but the ones that have nothing to do with the request. With
 * no answer at all the queue tries again first.
 */
export function extrasMayBeWhy(error: unknown, { isLastAttempt }: PublishTarget): boolean {
  if (error instanceof NoAnswerError) return Boolean(isLastAttempt);
  return !(
    error instanceof RefreshTokenError ||
    error instanceof DisconnectError ||
    error instanceof RateLimitError
  );
}

/** True only when Meta answered and named the request itself as the problem. */
function isParameterError(error: unknown): error is BadBodyError {
  if (!(error instanceof BadBodyError) || !error.body) return false;
  try {
    const answer = (JSON.parse(error.body) as { error?: { code?: number } }).error;
    return (
      (answer?.code !== undefined && PARAMETER_CODES.has(answer.code)) ||
      // Meta documents this one by name and without a code.
      error.body.includes('INVALID_LOCATION_ID')
    );
  } catch {
    return false;
  }
}

const PREFIX = 'Instagram: ';
const said = (error: BadBodyError) => error.message.replace(PREFIX, '');

/** Why something was left out, in one sentence. What Instagram itself said is marked as such. */
function reasonOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const sentence = text.replace(/\.?$/, '.');
  return sentence.startsWith(PREFIX)
    ? `Instagram says: ${sentence.slice(PREFIX.length)}`
    : sentence;
}

/** Says which option to change when Meta refused a post with collaborators or as a trial. */
export function explainRefusal(error: unknown, sent: ContainerParams): unknown {
  if (!isParameterError(error)) return error;
  if (sent.collaborators) {
    const names = instagramNames(JSON.parse(String(sent.collaborators)) as string[]);
    return new BadBodyError(
      error.identifier,
      `Not published. Instagram refused it with ${names} as collaborators. Check the names or remove them, then try again. Instagram says: ${said(error)}`,
      error.body
    );
  }
  if (sent.trial_params) {
    return new BadBodyError(
      error.identifier,
      `Not published. Instagram refused it as a trial reel; not every account can make them. Turn the trial off and try again. Instagram says: ${said(error)}`,
      error.body
    );
  }
  return error;
}

/** Keeps what a post had to go out without, for one message to the team. */
export class LeftOut {
  private readonly slidesOf = new Map<keyof typeof EXTRAS, number[]>();
  private reason: string | null = null;

  /** `why` is the error of Instagram, or a sentence; null when there is nothing to say. */
  add(extras: InstagramExtras, slide: number | null, why: unknown): void {
    for (const key of Object.keys(extras) as (keyof typeof EXTRAS)[]) {
      this.slidesOf.set(key, [...(this.slidesOf.get(key) ?? []), ...(slide ? [slide] : [])]);
    }
    this.reason ??= why ? reasonOf(why) : null;
  }

  warning(isStory: boolean): string | undefined {
    if (this.slidesOf.size === 0) return undefined;
    const names = [...this.slidesOf].map(
      ([key, slides]) => `${EXTRAS[key]}${slides.length > 0 ? ` (slide ${slides.join(', ')})` : ''}`
    );
    return [
      `The post is live, but without ${names.join(' and ')}.`,
      this.reason,
      isStory
        ? 'A story cannot be changed any more.'
        : 'You can add this to the post in the Instagram app.',
    ]
      .filter(Boolean)
      .join(' ');
  }
}

/**
 * The options and files of a post without what Instagram has no place for. This was checked when the
 * post was saved; one that slipped through is still better live without a tag than not live.
 */
export function withoutWrongExtras(
  item: PublishItem,
  leftOut: LeftOut
): { options: InstagramOptions | undefined; media: PublishMedia[] } {
  // Only an alt text that was settled with the post, not the library's automatic one.
  const media = item.media.map((file) => (file.ownAlt ? file : { ...file, alt: null }));
  const { tags, location, alt } = instagramOptionProblems({ ...item, media });
  const options = { ...item.options?.instagram };
  if (tags) {
    delete options.userTags;
    leftOut.add({ user_tags: '' }, null, tags);
  }
  if (location) {
    delete options.locationId;
    leftOut.add({ location_id: '' }, null, location);
  }
  if (!alt) return { options, media };
  leftOut.add({ alt_text: '' }, null, alt);
  const tooLong = (file: PublishMedia) => (file.alt?.length ?? 0) > INSTAGRAM_ALT_TEXT_MAX_LENGTH;
  return { options, media: media.map((file) => (tooLong(file) ? { ...file, alt: null } : file)) };
}
