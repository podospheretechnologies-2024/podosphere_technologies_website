import 'server-only';
import { isYouTubeQuotaReason, readYouTubeError, youtubeErrorMessage } from './youtube-errors';

const API_URL = 'https://www.googleapis.com/youtube/v3';
const TIMEOUT_MS = 30 * 1000;
/** `videos.list` takes this many ids, and costs one unit of the daily limit however many it gets. */
export const YOUTUBE_IDS_PER_REQUEST = 50;

export class YouTubeApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly reason: string | null
  ) {
    super(message);
    this.name = 'YouTubeApiError';
  }

  /** The login was taken back or has no channel: only a reconnect helps. */
  get isAuthError(): boolean {
    return this.status === 401;
  }

  /** The limit of the whole app is used up, so every other channel would get the same answer. */
  get isQuotaError(): boolean {
    return isYouTubeQuotaReason(this.reason);
  }
}

/** Google sends counts as text. A count that is hidden or switched off is left out. */
type Count = string | undefined;

export interface YouTubeChannel {
  id: string;
  snippet?: {
    title?: string;
    customUrl?: string;
    thumbnails?: { default?: { url?: string } };
  };
  statistics?: {
    viewCount?: Count;
    subscriberCount?: Count;
    hiddenSubscriberCount?: boolean;
    videoCount?: Count;
  };
}

export interface YouTubeVideoStatistics {
  id: string;
  statistics?: { viewCount?: Count; likeCount?: Count; commentCount?: Count };
}

/** null when YouTube does not say, which is not the same as 0. */
export function youtubeCount(value: Count): number | null {
  if (value === undefined || value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

async function list<T>(
  resource: string,
  params: Record<string, string>,
  accessToken: string
): Promise<T[]> {
  const response = await fetch(`${API_URL}/${resource}?${new URLSearchParams(params)}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    const error = readYouTubeError(await response.text().catch(() => ''));
    throw new YouTubeApiError(
      youtubeErrorMessage(error) ?? `YouTube did not answer (${response.status})`,
      response.status,
      error.reason
    );
  }
  // A broken answer must not look like a channel without videos: their numbers would be deleted.
  const { items } = ((await response.json()) ?? {}) as { items?: unknown };
  if (!Array.isArray(items)) {
    throw new YouTubeApiError(`YouTube did not give a list of ${resource}`, response.status, null);
  }
  return items as T[];
}

export async function fetchYouTubeChannel(
  channelId: string,
  accessToken: string
): Promise<YouTubeChannel | null> {
  const [channel] = await list<YouTubeChannel>(
    'channels',
    { part: 'snippet,statistics', id: channelId },
    accessToken
  );
  return channel ?? null;
}

/** At most `YOUTUBE_IDS_PER_REQUEST` ids. A video that is not on YouTube any more is left out. */
export function fetchYouTubeVideos(
  ids: readonly string[],
  accessToken: string
): Promise<YouTubeVideoStatistics[]> {
  return list('videos', { part: 'statistics', id: ids.join(',') }, accessToken);
}
