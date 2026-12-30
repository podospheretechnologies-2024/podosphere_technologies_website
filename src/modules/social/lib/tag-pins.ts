import {
  INSTAGRAM_MAX_TAGS,
  isInstagramUsername,
  readInstagramUsername,
  type InstagramTag,
} from '../config/channel-options';

/** A tag that is being placed on a picture. Its name can still be empty. */
export interface TagPin {
  key: string;
  mediaId: string;
  username: string;
  /** Parts of the width and height, 0 to 1. */
  x: number;
  y: number;
}

export interface PinPlace {
  x: number;
  y: number;
}

const CENTRE = 0.5;
const STEP = 0.01;
const BIG_STEP = 0.05;

/** Inside the picture, and not finer than Instagram shows. */
export function toPlace(value: number): number {
  if (!Number.isFinite(value)) return CENTRE;
  return Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000;
}

/** Where on the picture a tap was, whatever size the picture has on this screen. */
export function placeOfTap(
  box: { left: number; top: number; width: number; height: number },
  tap: { clientX: number; clientY: number }
): PinPlace {
  return {
    x: toPlace((tap.clientX - box.left) / box.width),
    y: toPlace((tap.clientY - box.top) / box.height),
  };
}

/** A finger is never quite still, so a move this small is still a tap. */
const TAP_PIXELS = 4;

export function isDrag(
  from: { clientX: number; clientY: number },
  to: { clientX: number; clientY: number }
): boolean {
  return Math.hypot(to.clientX - from.clientX, to.clientY - from.clientY) > TAP_PIXELS;
}

const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** The place after an arrow key, or null for any other key. Shift takes bigger steps. */
export function nudge({ x, y }: PinPlace, key: string, big: boolean): PinPlace | null {
  const arrow = ARROWS[key];
  if (!arrow) return null;
  const step = big ? BIG_STEP : STEP;
  return { x: toPlace(x + arrow[0] * step), y: toPlace(y + arrow[1] * step) };
}

/** The middle of the picture, or a little below it when somebody is there already. */
export function freePlace(taken: readonly PinPlace[]): PinPlace {
  let y = CENTRE;
  while (y < 1 && taken.some((pin) => pin.x === CENTRE && Math.abs(pin.y - y) < BIG_STEP)) {
    y = toPlace(y + 2 * BIG_STEP);
  }
  return { x: CENTRE, y };
}

/** Why this name cannot be added, or null. `others` are the names that are there already. */
export function usernameProblem(typed: string, others: readonly string[]): string | null {
  const name = readInstagramUsername(typed);
  if (!name) return 'Type the Instagram name, for example @asha.decor';
  if (!isInstagramUsername(name)) {
    return 'An Instagram name has only letters, numbers, dots and underscores, up to 30';
  }
  return others.some((other) => readInstagramUsername(other) === name)
    ? `@${name} is here already`
    : null;
}

/** What to do about a name that was typed and is not in the post, or null for an empty field. */
export function unfinishedNameProblem(
  title: string,
  typed: string,
  names: readonly string[]
): string | null {
  const text = typed.trim();
  if (!text) return null;
  const wrong = usernameProblem(text, names);
  return wrong
    ? `${title}: "${text}" was not added. ${wrong}. Correct it or empty the field`
    : `${title}: "${text}" is typed but not added yet. Press Add, or empty the field`;
}

export function pinProblem(pin: TagPin, pins: readonly TagPin[]): string | null {
  return usernameProblem(
    pin.username,
    pins
      .slice(0, pins.indexOf(pin))
      .filter((other) => other.mediaId === pin.mediaId)
      .map((other) => other.username)
  );
}

export function isPictureFull(pins: readonly TagPin[], mediaId: string): boolean {
  return pins.filter((pin) => pin.mediaId === mediaId).length >= INSTAGRAM_MAX_TAGS;
}

export function toPins(tags: readonly InstagramTag[], mediaIds: readonly string[]): TagPin[] {
  return tags
    .filter((tag) => mediaIds.includes(tag.mediaId))
    .map((tag) => ({
      ...tag,
      key: `${tag.mediaId} ${tag.username}`,
      x: tag.x ?? CENTRE,
      y: tag.y ?? CENTRE,
    }));
}

export function toTags(pins: readonly TagPin[]): InstagramTag[] {
  return pins.map(({ mediaId, username, x, y }) => ({
    mediaId,
    username: readInstagramUsername(username),
    x,
    y,
  }));
}

/**
 * The tags after the files of the post changed: those of a file that is gone go with it. The one
 * video of a reel that comes back from the video editor is a new file with the same people in it.
 */
export function tagsAfterMediaChange(
  tags: readonly InstagramTag[],
  before: readonly { id: string; type: string }[],
  now: readonly { id: string; type: string }[]
): InstagramTag[] {
  const [old, edited] = [before[0], now[0]];
  const sameReel =
    before.length === 1 && now.length === 1 && old.type === 'video' && edited.type === 'video';
  return tags
    .map((tag) => (sameReel && tag.mediaId === old.id ? { ...tag, mediaId: edited.id } : tag))
    .filter((tag) => now.some((item) => item.id === tag.mediaId));
}
