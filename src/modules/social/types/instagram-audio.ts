/** The two catalogues that Instagram has; the values are Meta's. */
export const INSTAGRAM_AUDIO_KINDS = ['music', 'original_sound'] as const;
export type InstagramAudioKind = (typeof INSTAGRAM_AUDIO_KINDS)[number];

export const INSTAGRAM_AUDIO_QUERY_MAX_LENGTH = 100;

/** Only the id is always known. */
export interface InstagramAudioItem {
  id: string;
  title: string | null;
  /** The artist of a song, or the @name of the account behind an original sound. */
  artist: string | null;
  seconds: number | null;
  cover: string | null;
  /** A file to listen to. It stops working after a while, so it is never stored. */
  previewUrl: string | null;
  kind: InstagramAudioKind;
}

/** Read live from Instagram each time; without a search these are the trending sounds. */
export interface InstagramAudioResponse {
  sounds: InstagramAudioItem[];
}
