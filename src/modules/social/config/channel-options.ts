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

/** A sound of Instagram's own catalogue under a reel. */
export const instagramOptionsSchema = z.object({
  audioId: z.string().max(ID_MAX_LENGTH).optional(),
  /** Title and artist of `audioId`, only to show people which sound it is. Never sent to Meta. */
  audioTitle: z.string().max(INSTAGRAM_SOUND_LABEL_MAX_LENGTH).optional(),
  audioArtist: z.string().max(INSTAGRAM_SOUND_LABEL_MAX_LENGTH).optional(),
  audioVolume: volume,
  /** How loud the video's own sound stays under it. */
  videoVolume: volume,
});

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

/** The value without spaces around it, or undefined when there is nothing in it. */
function strip(key: string, value: unknown): unknown {
  if (DEFAULTS.has(key) && DEFAULTS.get(key) === value) return undefined;
  if (typeof value === 'string') return value.trim() || undefined;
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
  // Neither does a title or a volume without its sound.
  if (out.instagram && !out.instagram.audioId) out.instagram = {};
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
 * none keep the version they were approved in. A board or a sound counts by its id, not by its name.
 */
export function channelOptionsKey(options: ChannelOptions | null | undefined): string | undefined {
  const cleaned = cleanChannelOptions(options);
  if (cleaned?.pinterest) delete cleaned.pinterest.boardName;
  if (cleaned?.instagram) {
    delete cleaned.instagram.audioTitle;
    delete cleaned.instagram.audioArtist;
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
    ['Sound', sound && instagramSoundName(sound)],
    ['Sound volume', volumeText(sound?.audioVolume)],
    ["Video's own volume", volumeText(sound?.videoVolume)],
  ];
  return lines.flatMap(([label, value]) => (value ? [{ label, value }] : []));
}
