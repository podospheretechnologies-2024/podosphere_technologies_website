import type { PublishRule, PublishRuleItem, PublishRuleMedia } from './types';

/** From Meta's "IG User Media" page. */
export const INSTAGRAM_ALT_TEXT_MAX_LENGTH = 1000;

export type InstagramOption = 'collaborators' | 'tags' | 'location' | 'trial' | 'sound';

type Media = readonly PublishRuleMedia[];

/** Several files are always a carousel in the feed, whatever each was uploaded as. */
const isStory = (media: Media) => media.length === 1 && media[0].format === 'story';

/** Every video that is no story and stands alone goes out as a reel. */
const isReel = (media: Media) => media.length === 1 && media[0].type === 'video' && !isStory(media);

/** Whether Instagram has this option for these files. */
export function instagramHas(option: InstagramOption, media: Media): boolean {
  switch (option) {
    case 'collaborators':
    case 'location':
      return media.length > 0 && !isStory(media);
    case 'tags':
      return media.length === 1 || media.some((item) => item.type === 'image');
    case 'trial':
    case 'sound':
      return isReel(media);
  }
}

/** Instagram takes a sound of its catalogue only for a reel. */
export const instagramSoundProblem: PublishRule = ({ media, options }) =>
  !options?.instagram?.audioId || instagramHas('sound', media)
    ? null
    : 'An Instagram sound needs one video as a reel. Remove the sound, or attach one video that is not a story';

const slides = (media: Media, found: readonly boolean[]) =>
  media.length > 1
    ? ` on slide ${found.flatMap((hit, index) => (hit ? [index + 1] : [])).join(', ')}`
    : '';

function tagsProblem({ media, options }: PublishRuleItem): string | null {
  const tags = options?.instagram?.userTags ?? [];
  if (tags.some((tag) => !media.some((item) => item.id === tag.mediaId))) {
    return 'Somebody is tagged on a picture that is no longer in the post. Remove that tag';
  }
  const tagsOf = (item: PublishRuleMedia) => tags.filter((tag) => tag.mediaId === item.id);
  const onVideo = media.map((item) => item.type === 'video' && tagsOf(item).length > 0);
  if (media.length > 1 && onVideo.includes(true)) {
    return `Instagram has no tags on a video in a carousel. Remove the tagged people${slides(media, onVideo)}`;
  }
  if (isStory(media)) return null;
  const noPlace = media.map(
    (item) => item.type === 'image' && tagsOf(item).some(({ x, y }) => x == null || y == null)
  );
  return noPlace.includes(true)
    ? `Show where on the picture the tagged people are${slides(media, noPlace)}`
    : null;
}

function altProblem({ media }: PublishRuleItem): string | null {
  const tooLong = media.map(
    (item) => item.type === 'image' && (item.alt?.length ?? 0) > INSTAGRAM_ALT_TEXT_MAX_LENGTH
  );
  return tooLong.includes(true) && !isStory(media)
    ? `The alt text${slides(media, tooLong)} is too long. Instagram takes up to ${INSTAGRAM_ALT_TEXT_MAX_LENGTH} characters`
    : null;
}

function trialProblem({ media, options }: PublishRuleItem): string | null {
  if (!options?.instagram?.trial) return null;
  if (!instagramHas('trial', media)) {
    return 'A trial reel needs exactly one video that is not a story. Turn the trial off, or attach one video';
  }
  // Meta says nothing about the two together, so nobody finds out on a live post.
  return options.instagram.collaborators?.length
    ? 'A trial reel cannot have collaborators. Remove them, or turn the trial off'
    : null;
}

/** What is wrong with each option, so that the composer can say it next to that option. */
export function instagramOptionProblems(
  item: PublishRuleItem
): Partial<Record<InstagramOption | 'alt', string>> {
  const { collaborators, locationId } = item.options?.instagram ?? {};
  const onStory = isStory(item.media);
  const problems: Record<InstagramOption | 'alt', string | null> = {
    collaborators:
      onStory && collaborators?.length
        ? 'An Instagram story cannot have collaborators. Remove them, or publish it in the feed'
        : null,
    tags: tagsProblem(item),
    location:
      onStory && locationId
        ? 'An Instagram story cannot have a location. Remove it, or publish it in the feed'
        : null,
    trial: trialProblem(item),
    sound: instagramSoundProblem(item),
    alt: altProblem(item),
  };
  return Object.fromEntries(Object.entries(problems).filter(([, problem]) => problem !== null));
}

/** The first reason Instagram would refuse the options of this post. */
export const instagramOptionsProblem: PublishRule = (item) =>
  Object.values(instagramOptionProblems(item))[0] ?? null;
