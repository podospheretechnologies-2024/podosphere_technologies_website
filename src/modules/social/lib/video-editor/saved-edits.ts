import { z } from 'zod';
import { SUBTITLE_ACCENTS, SUBTITLE_STYLES } from '../../config/subtitle-styles';
import { isHexColour } from './draw-subtitles';
import type { SubtitleCue } from './subtitles';

const wordSchema = z.object({ text: z.string().min(1), start: z.number(), end: z.number() });
const cueSchema = z.object({
  id: z.string(),
  words: z.array(wordSchema).min(1),
  start: z.number(),
  end: z.number(),
}) satisfies z.ZodType<SubtitleCue>;

const draftSchema = z.object({
  cues: z.array(cueSchema),
  styleId: z.string(),
  accent: z.string().refine(isHexColour),
  position: z.number().min(0).max(1),
  size: z.number().min(0.1).max(3),
  /** 0 to 100 */
  originalVolume: z.number().min(0).max(100),
  musicVolume: z.number().min(0).max(100),
  musicStart: z.number().min(0),
  /** Only the name is remembered, so the person knows which file to choose again. */
  musicName: z.string().nullable(),
});
export type EditDraft = z.infer<typeof draftSchema>;

const savedEditSchema = z.object({
  mediaId: z.string(),
  /** The video before anything was put on it. */
  source: z.object({ id: z.string(), url: z.string() }),
  draft: draftSchema,
});
export type SavedEdit = Omit<z.infer<typeof savedEditSchema>, 'mediaId'>;

const KEY = 'podo-video-edits';
const KEPT = 20;

export function newDraft(accent: string | null): EditDraft {
  return {
    cues: [],
    styleId: SUBTITLE_STYLES[0].id,
    accent: accent ?? SUBTITLE_ACCENTS[0],
    position: 0.72,
    size: 1,
    originalVolume: 100,
    musicVolume: 80,
    musicStart: 0,
    musicName: null,
  };
}

function readAll(): z.infer<typeof savedEditSchema>[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return (Array.isArray(stored) ? stored : []).flatMap((entry) => {
      const checked = savedEditSchema.safeParse(entry);
      return checked.success ? [checked.data] : [];
    });
  } catch {
    return [];
  }
}

/**
 * How a finished video was made, by the id of that video. Opening it again goes on from the video
 * without subtitles, so new ones are not drawn over the old ones. Kept in this browser only.
 */
export function findSavedEdit(mediaId: string): SavedEdit | null {
  return readAll().find((entry) => entry.mediaId === mediaId) ?? null;
}

export function rememberEdit(mediaId: string, edit: SavedEdit): void {
  const others = readAll().filter((entry) => entry.mediaId !== mediaId);
  try {
    localStorage.setItem(KEY, JSON.stringify([{ mediaId, ...edit }, ...others].slice(0, KEPT)));
  } catch {
    // Without room for it the video is still saved, it only cannot be changed later.
  }
}
