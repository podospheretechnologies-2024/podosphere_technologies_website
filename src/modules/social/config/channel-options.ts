import { z } from 'zod';
import { baseProvider } from './channel-traits';

/**
 * Extra fields of a post for one channel, e.g. the title of a YouTube video. Everything is optional:
 * a post without options is published exactly as it was before they existed. Stored in
 * `SocialPost.settings.options` of the first post of the channel's thread.
 */
export const YOUTUBE_TITLE_MAX_LENGTH = 100;
export const YOUTUBE_DESCRIPTION_MAX_LENGTH = 5000;
export const YOUTUBE_TAGS_MAX_LENGTH = 500;
export const YOUTUBE_PRIVACY = ['public', 'unlisted', 'private'] as const;
export type YouTubePrivacy = (typeof YOUTUBE_PRIVACY)[number];

export const YOUTUBE_PRIVACY_LABELS: Record<YouTubePrivacy, string> = {
  public: 'Public',
  unlisted: 'Unlisted',
  private: 'Private',
};

export const PINTEREST_TITLE_MAX_LENGTH = 100;
export const PINTEREST_LINK_MAX_LENGTH = 2048;
export const PINTEREST_ALT_TEXT_MAX_LENGTH = 500;
/** What Pinterest takes in one carousel. */
export const PINTEREST_MAX_IMAGES = 5;
const PINTEREST_BOARD_NAME_MAX_LENGTH = 180;
export const LINKEDIN_DOCUMENT_TITLE_MAX_LENGTH = 100;
/** For the title and for the artist of an Instagram sound. */
export const INSTAGRAM_SOUND_LABEL_MAX_LENGTH = 150;
/** What Instagram uses when no volume is sent; 1 is the lowest it takes. */
export const INSTAGRAM_FULL_VOLUME = 100;
export const ID_MAX_LENGTH = 64;
/** Limits from Meta's "IG User Media" page. The tags are per picture or video. */
export const INSTAGRAM_MAX_COLLABORATORS = 3;
export const INSTAGRAM_MAX_TAGS = 20;
/** More than a full carousel can have; a longer list is not from this app. */
export const INSTAGRAM_MAX_POST_TAGS = 200;
const INSTAGRAM_LOCATION_NAME_MAX_LENGTH = 180;
/** Who decides that a trial reel goes to everyone: a person in the app, or Instagram itself. */
export const INSTAGRAM_TRIALS = ['MANUAL', 'SS_PERFORMANCE'] as const;
export type InstagramTrial = (typeof INSTAGRAM_TRIALS)[number];

/** YouTube counts a comma between tags, and quotes around a tag with a space. */
export function youtubeTagsLength(tags: readonly string[]): number {
  const text = tags.reduce((sum, tag) => sum + tag.length + (/\s/.test(tag) ? 2 : 0), 0);
  return text + Math.max(0, tags.length - 1);
}

const noAngleBrackets = (what: string) => [/^[^<>]*$/, `${what} cannot have < or > in it`] as const;

export const youtubeOptionsSchema = z.object({
  title: z
    .string()
    .max(
      YOUTUBE_TITLE_MAX_LENGTH,
      `The YouTube title can be at most ${YOUTUBE_TITLE_MAX_LENGTH} characters`
    )
    .regex(...noAngleBrackets('The YouTube title'))
    .optional(),
  privacy: z.enum(YOUTUBE_PRIVACY).optional(),
  tags: z
    .array(z.string().regex(...noAngleBrackets('YouTube tags')))
    .refine((tags) => youtubeTagsLength(tags) <= YOUTUBE_TAGS_MAX_LENGTH, {
      message: `YouTube tags can be at most ${YOUTUBE_TAGS_MAX_LENGTH} characters together`,
    })
    .optional(),
  /** `false` is an answer too; left out, the channel's own setting counts. */
  madeForKids: z.boolean().optional(),
  /** Realistic content that was made or changed with AI. */
  synthetic: z.boolean().optional(),
  /** An image of the media library. */
  thumbnailMediaId: z.string().max(ID_MAX_LENGTH).optional(),
});

export const pinterestOptionsSchema = z.object({
  boardId: z.string().max(ID_MAX_LENGTH).optional(),
  /** Name of `boardId`, only to show people which board it is. Never sent to Pinterest. */
  boardName: z.string().max(PINTEREST_BOARD_NAME_MAX_LENGTH).optional(),
  title: z
    .string()
    .max(
      PINTEREST_TITLE_MAX_LENGTH,
      `The Pinterest title can be at most ${PINTEREST_TITLE_MAX_LENGTH} characters`
    )
    .optional(),
  link: z
    .url({ protocol: /^https?$/, error: 'The Pinterest link must start with http:// or https://' })
    .max(PINTEREST_LINK_MAX_LENGTH, 'The Pinterest link is too long')
    .optional(),
  altText: z
    .string()
    .max(
      PINTEREST_ALT_TEXT_MAX_LENGTH,
      `The Pinterest alt text can be at most ${PINTEREST_ALT_TEXT_MAX_LENGTH} characters`
    )
    .optional(),
  /** Several images as one carousel. Without it only the first image goes out. */
  carousel: z.boolean().optional(),
});

/** For the personal profile and the company page. */
export const linkedinOptionsSchema = z.object({
  /** Publish the images as one document that people swipe through. */
  asDocument: z.boolean().optional(),
  documentTitle: z
    .string()
    .max(
      LINKEDIN_DOCUMENT_TITLE_MAX_LENGTH,
      `The LinkedIn document title can be at most ${LINKEDIN_DOCUMENT_TITLE_MAX_LENGTH} characters`
    )
    .optional(),
});

const volume = z.number().int().min(1).max(INSTAGRAM_FULL_VOLUME).optional();

const INSTAGRAM_USERNAME = /^[a-z0-9._]{1,30}$/;

/** "@Asha.Decor" or the address of a profile as Instagram writes the name: "asha.decor". */
export function readInstagramUsername(text: string): string {
  return text
    .trim()
    .replace(/^(https?:\/\/)?(www\.)?instagram\.com\//i, '')
    .replace(/^@/, '')
    .replace(/\/?(\?.*)?$/, '')
    .toLowerCase();
}

export function isInstagramUsername(name: string): boolean {
  return INSTAGRAM_USERNAME.test(name);
}

const instagramUsername = z
  .string()
  .regex(
    INSTAGRAM_USERNAME,
    'An Instagram name has only letters, numbers, dots and underscores, up to 30'
  );
const place = z.number().min(0).max(1).optional();

/** Somebody tagged on one file of the post. The place is a part of the width and height. */
const instagramTagSchema = z
  .object({
    mediaId: z.string().min(1).max(ID_MAX_LENGTH),
    username: instagramUsername,
    x: place,
    y: place,
  })
  .refine(({ x, y }) => (x === undefined) === (y === undefined), {
    message: 'A tag needs both sides of its place on the picture',
  });

export type InstagramTag = z.infer<typeof instagramTagSchema>;

/** Extra fields of an Instagram post, and a sound of Instagram's own catalogue under a reel. */
export const instagramOptionsSchema = z.object({
  /** Usernames that are invited to share the post as their own. */
  collaborators: z
    .array(instagramUsername)
    .max(
      INSTAGRAM_MAX_COLLABORATORS,
      `Instagram takes up to ${INSTAGRAM_MAX_COLLABORATORS} collaborators`
    )
    .optional(),
  userTags: z
    .array(instagramTagSchema)
    .max(INSTAGRAM_MAX_POST_TAGS, `A post can have up to ${INSTAGRAM_MAX_POST_TAGS} tagged people`)
    .refine(
      (tags) => {
        const perFile = new Map<string, number>();
        return tags.every(({ mediaId }) => {
          const count = (perFile.get(mediaId) ?? 0) + 1;
          perFile.set(mediaId, count);
          return count <= INSTAGRAM_MAX_TAGS;
        });
      },
      { message: `Instagram takes up to ${INSTAGRAM_MAX_TAGS} tagged people on one picture` }
    )
    .optional(),
  /** The Facebook Page behind the channel; Instagram uses the address of that Page. */
  locationId: z.string().max(ID_MAX_LENGTH).optional(),
  /** Name of `locationId`, only to show people which place it is. Never sent to Meta. */
  locationName: z.string().max(INSTAGRAM_LOCATION_NAME_MAX_LENGTH).optional(),
  trial: z.enum(INSTAGRAM_TRIALS).optional(),
  audioId: z.string().max(ID_MAX_LENGTH).optional(),
  /** Title and artist of `audioId`, only to show people which sound it is. Never sent to Meta. */
  audioTitle: z.string().max(INSTAGRAM_SOUND_LABEL_MAX_LENGTH).optional(),
  audioArtist: z.string().max(INSTAGRAM_SOUND_LABEL_MAX_LENGTH).optional(),
  audioVolume: volume,
  /** How loud the video's own sound stays under it. */
  videoVolume: volume,
});

/** Everything that belongs to the sound. */
const INSTAGRAM_SOUND_KEYS = [
  'audioId',
  'audioTitle',
  'audioArtist',
  'audioVolume',
  'videoVolume',
] as const satisfies readonly (keyof z.infer<typeof instagramOptionsSchema>)[];

const OPTION_SCHEMAS = {
  youtube: youtubeOptionsSchema,
  pinterest: pinterestOptionsSchema,
  linkedin: linkedinOptionsSchema,
  instagram: instagramOptionsSchema,
} as const;

/** Base providers that have options. */
export type OptionsPlatform = keyof typeof OPTION_SCHEMAS;
export const OPTIONS_PLATFORMS = Object.keys(OPTION_SCHEMAS) as OptionsPlatform[];

export type YouTubeOptions = z.infer<typeof youtubeOptionsSchema>;
export type PinterestOptions = z.infer<typeof pinterestOptionsSchema>;
export type LinkedInOptions = z.infer<typeof linkedinOptionsSchema>;
export type InstagramOptions = z.infer<typeof instagramOptionsSchema>;

/** One key per platform; a thread only keeps the one of its own channel. */
export interface ChannelOptions {
  youtube?: YouTubeOptions;
  pinterest?: PinterestOptions;
  linkedin?: LinkedInOptions;
  instagram?: InstagramOptions;
}

/** Without these fields the post is the same as with this value, so the value counts as empty. */
const DEFAULTS = new Map<string, unknown>([
  ['privacy', 'public'],
  ['synthetic', false],
  ['carousel', false],
  ['asDocument', false],
  ['audioVolume', INSTAGRAM_FULL_VOLUME],
  ['videoVolume', INSTAGRAM_FULL_VOLUME],
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function cleanUsernames(value: unknown[]): unknown[] {
  const names = value.map((name) =>
    typeof name === 'string' ? readInstagramUsername(name) : name
  );
  return [...new Set(names)]
    .filter((name) => name !== '' && name != null)
    .sort((a, b) => compare(String(a), String(b)));
}

const round = (value: unknown) =>
  typeof value === 'number' ? Math.round(value * 1000) / 1000 : (value ?? undefined);

/** One tag per person and file, in a fixed order. What is no tag stays, so the schema refuses it. */
function cleanTags(value: unknown[]): unknown[] {
  const tags = new Map<string, unknown>();
  for (const tag of value) {
    if (!isRecord(tag) || typeof tag.username !== 'string') {
      tags.set(`? ${tags.size}`, tag);
      continue;
    }
    const username = readInstagramUsername(tag.username);
    const key = `${String(tag.mediaId)} ${username}`;
    if (!username || tags.has(key)) continue;
    const [x, y] = [round(tag.x), round(tag.y)];
    tags.set(key, {
      mediaId: tag.mediaId,
      username,
      ...(x === undefined ? {} : { x }),
      ...(y === undefined ? {} : { y }),
    });
  }
  return [...tags].sort(([a], [b]) => compare(a, b)).map(([, tag]) => tag);
}

/** Lists where the order means nothing, or where one thing can be written in several ways. */
const LISTS = new Map<string, (value: unknown[]) => unknown[]>([
  ['collaborators', cleanUsernames],
  ['userTags', cleanTags],
]);

/** The value without spaces around it, or undefined when there is nothing in it. */
function strip(key: string, value: unknown): unknown {
  if (DEFAULTS.has(key) && DEFAULTS.get(key) === value) return undefined;
  if (typeof value === 'string') return value.trim() || undefined;
  const cleanList = LISTS.get(key);
  if (cleanList && Array.isArray(value)) {
    const items = cleanList(value);
    return items.length > 0 ? items : undefined;
  }
  if (Array.isArray(value)) {
    const items = value.map((item) => (typeof item === 'string' ? item.trim() : item));
    const unique = [...new Set(items)].filter((item) => item !== '' && item != null);
    return unique.length > 0 ? unique : undefined;
  }
  return value ?? undefined;
}

/** Known fields only and always in the same order, so equal options give equal JSON. */
function stripFields(input: unknown): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  if (!isRecord(input)) return out;
  for (const platform of OPTIONS_PLATFORMS) {
    const fields = input[platform];
    if (!isRecord(fields)) continue;
    const kept = Object.keys(OPTION_SCHEMAS[platform].shape)
      .map((key) => [key, strip(key, fields[key])] as const)
      .filter(([, value]) => value !== undefined);
    out[platform] = Object.fromEntries(kept);
  }
  // A name without its board says nothing.
  if (out.pinterest && !out.pinterest.boardId) delete out.pinterest.boardName;
  // Neither does a title or a volume without its sound, or a name without its place.
  if (out.instagram && !out.instagram.audioId) {
    for (const key of INSTAGRAM_SOUND_KEYS) delete out.instagram[key];
  }
  if (out.instagram && !out.instagram.locationId) delete out.instagram.locationName;
  return out;
}

/** What a request may send: empty fields count as not filled in. */
export const channelOptionsSchema = z.preprocess(
  (input) => (isRecord(input) ? stripFields(input) : input),
  z.object({
    youtube: youtubeOptionsSchema.optional(),
    pinterest: pinterestOptionsSchema.optional(),
    linkedin: linkedinOptionsSchema.optional(),
    instagram: instagramOptionsSchema.optional(),
  })
);

/** The options without empty fields, or undefined when nothing is set. */
export function cleanChannelOptions(
  options: ChannelOptions | null | undefined
): ChannelOptions | undefined {
  const filled = Object.entries(stripFields(options)).filter(
    ([, fields]) => Object.keys(fields).length > 0
  );
  return filled.length > 0 ? (Object.fromEntries(filled) as ChannelOptions) : undefined;
}

/** The platform whose options a channel has, or null for a channel without any. */
export function optionsPlatform(providerIdentifier: string): OptionsPlatform | null {
  const base = baseProvider(providerIdentifier);
  return OPTIONS_PLATFORMS.find((platform) => platform === base) ?? null;
}

/** Cleaned, and only what belongs to this channel. */
export function optionsForProvider(
  options: ChannelOptions | null | undefined,
  providerIdentifier: string
): ChannelOptions | undefined {
  const platform = optionsPlatform(providerIdentifier);
  return platform ? cleanChannelOptions({ [platform]: options?.[platform] }) : undefined;
}

/** Reads `SocialPost.settings`. A field that is not valid is left out, the others stay. */
export function readChannelOptions(settings: unknown): ChannelOptions | undefined {
  const stored = stripFields(isRecord(settings) ? settings.options : undefined);
  for (const platform of OPTIONS_PLATFORMS) {
    const fields = stored[platform];
    if (!fields) continue;
    const shape: Record<string, z.ZodType> = OPTION_SCHEMAS[platform].shape;
    for (const key of Object.keys(fields)) {
      if (!shape[key].safeParse(fields[key]).success) delete fields[key];
    }
  }
  return cleanChannelOptions(stored);
}

/**
 * Stands for what the options change about the post; undefined without options, so posts that have
 * none keep the version they were approved in. A board, a sound or a place counts by its id, not by
 * its name.
 */
export function channelOptionsKey(options: ChannelOptions | null | undefined): string | undefined {
  const cleaned = cleanChannelOptions(options);
  if (cleaned?.pinterest) delete cleaned.pinterest.boardName;
  if (cleaned?.instagram) {
    delete cleaned.instagram.audioTitle;
    delete cleaned.instagram.audioArtist;
    delete cleaned.instagram.locationName;
  }
  return cleaned && JSON.stringify(cleaned);
}

/** Every text in the options that people will read once the post is live. */
export function channelOptionTexts(options: ChannelOptions | null | undefined): string[] {
  return [
    options?.youtube?.title,
    options?.pinterest?.title,
    options?.pinterest?.altText,
    options?.linkedin?.documentTitle,
  ].filter((text): text is string => Boolean(text));
}

/** Files of the media library that the options point at; they need the same checks as other media. */
export function channelOptionMediaIds(options: ChannelOptions | null | undefined): string[] {
  const id = options?.youtube?.thumbnailMediaId;
  return id ? [id] : [];
}

/** The options without tags on files that are no longer in the post. */
export function withoutLostTags<T extends ChannelOptions | null | undefined>(
  options: T,
  mediaIds: readonly string[]
): T {
  const tags = options?.instagram?.userTags;
  if (!tags || tags.every((tag) => mediaIds.includes(tag.mediaId))) return options;
  const userTags = tags.filter((tag) => mediaIds.includes(tag.mediaId));
  return { ...options, instagram: { ...options.instagram, userTags } } as T;
}

/** The options without the sound. */
export function withoutSound(options: InstagramOptions): InstagramOptions {
  const rest = { ...options };
  for (const key of INSTAGRAM_SOUND_KEYS) delete rest[key];
  return rest;
}

export interface OptionLine {
  label: string;
  value: string;
}

/** "Title · Artist", as far as they are known. */
export function instagramSoundName({ audioTitle, audioArtist }: InstagramOptions): string {
  return audioTitle ? [audioTitle, audioArtist].filter(Boolean).join(' · ') : 'Chosen on Instagram';
}

function volumeText(value: number | undefined): string | undefined {
  return value === undefined || value === INSTAGRAM_FULL_VOLUME ? undefined : `${value}%`;
}

/** "@a, @b" */
export function instagramNames(names: readonly string[]): string {
  return names.map((name) => `@${name}`).join(', ');
}

/** Who is tagged, and on how many slides when that is more than one. */
function taggedText(tags: readonly InstagramTag[] | undefined): string | undefined {
  if (!tags?.length) return undefined;
  const files = new Set(tags.map((tag) => tag.mediaId)).size;
  const names = instagramNames([...new Set(tags.map((tag) => tag.username))]);
  return files > 1 ? `${names} (on ${files} slides)` : names;
}

/** What a trial reel is, for people who never heard of it. */
export const INSTAGRAM_TRIAL_TEXTS: Record<InstagramTrial, string> = {
  MANUAL:
    "Shown first to people who don't follow this account; the team decides when followers see it",
  SS_PERFORMANCE:
    "Shown first to people who don't follow this account; followers see it too if it does well",
};

/** The options as short lines for people, e.g. for a client who approves the post. No ids. */
export function describeChannelOptions(options: ChannelOptions | null | undefined): OptionLine[] {
  const { youtube, pinterest, linkedin, instagram } = options ?? {};
  const sound = instagram?.audioId ? instagram : undefined;
  const madeForKids = youtube?.madeForKids;
  const lines: [string, string | undefined][] = [
    ['Title', youtube?.title],
    ['Visibility', youtube?.privacy && YOUTUBE_PRIVACY_LABELS[youtube.privacy]],
    ['Tags', youtube?.tags?.join(', ')],
    ['Made for kids', madeForKids === undefined ? undefined : madeForKids ? 'Yes' : 'No'],
    ['Made or changed with AI', youtube?.synthetic ? 'Yes' : undefined],
    ['Thumbnail', youtube?.thumbnailMediaId && 'Own picture'],
    ['Title', pinterest?.title],
    ['Board', pinterest?.boardName],
    ['Link', pinterest?.link],
    ['Alt text', pinterest?.altText],
    [
      'Shown as',
      pinterest?.carousel ? `Carousel of the first ${PINTEREST_MAX_IMAGES} images` : undefined,
    ],
    ['Shown as', linkedin?.asDocument ? 'Document' : undefined],
    ['Document title', linkedin?.asDocument ? linkedin.documentTitle : undefined],
    [
      'Collaborators',
      instagram?.collaborators?.length ? instagramNames(instagram.collaborators) : undefined,
    ],
    ['Tagged people', taggedText(instagram?.userTags)],
    ['Location', instagram?.locationId && (instagram.locationName ?? "The Page's own address")],
    ['Trial reel', instagram?.trial && INSTAGRAM_TRIAL_TEXTS[instagram.trial]],
    ['Sound', sound && instagramSoundName(sound)],
    ['Sound volume', volumeText(sound?.audioVolume)],
    ["Video's own volume", volumeText(sound?.videoVolume)],
  ];
  return lines.flatMap(([label, value]) => (value ? [{ label, value }] : []));
}
