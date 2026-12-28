import 'server-only';
import type { SocialIntegration } from '@/generated/prisma/client';
import { getServerEnv } from '@/shared/lib/env';
import type { ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import {
  ID_MAX_LENGTH,
  INSTAGRAM_SOUND_LABEL_MAX_LENGTH,
} from '../../../../config/channel-options';
import type {
  InstagramAudioItem,
  InstagramAudioKind,
  InstagramAudioResponse,
} from '../../../../types/instagram-audio';
import { findChannelToRead, mustReconnect, tokenToRead } from '../../channel-read';
import { GraphApiError, graphGet } from './graph-client';

const READ_TIMEOUT_MS = 15 * 1000;
const INVALID_TOKEN_CODE = 190;

/** Sounds of Instagram's catalogue that this channel may put under a reel, trending without a query. */
export async function listInstagramAudio(
  scope: ClientScope,
  integrationId: string,
  { kind, query }: { kind: InstagramAudioKind; query: string }
): Promise<InstagramAudioResponse> {
  const integration = await findChannelToRead(scope, integrationId, 'instagram', 'an Instagram');
  const token = await tokenToRead(integration);
  const env = getServerEnv();

  let answer: { audio?: unknown };
  try {
    answer = await graphGet(
      { version: env.META_GRAPH_VERSION, appSecret: env.META_APP_SECRET || undefined },
      'ig_audio',
      token,
      { audio_type: kind, user_id: integration.internalId, search_query: query || undefined },
      AbortSignal.timeout(READ_TIMEOUT_MS)
    );
  } catch (error) {
    throw instagramReadError(error, integration, 'sounds');
  }
  const rows = answer.audio ?? [];
  if (!Array.isArray(rows)) {
    throw new HttpError(502, 'Instagram sent an answer that could not be read');
  }

  const sounds = new Map<string, InstagramAudioItem>();
  for (const row of rows) {
    const sound = toSound(row, kind);
    if (sound) sounds.set(sound.id, sound);
  }
  return { sounds: [...sounds.values()] };
}

/** Why something could not be read from Instagram, in words for the team. `what` is e.g. "sounds". */
export function instagramReadError(
  error: unknown,
  integration: SocialIntegration,
  what: string
): HttpError {
  if (!(error instanceof GraphApiError)) {
    return new HttpError(502, 'Instagram could not be reached. Try again in a moment.');
  }
  if (error.code === INVALID_TOKEN_CODE) return mustReconnect(integration);
  if (error.isPermissionError) {
    return new HttpError(
      409,
      `Instagram does not let ${integration.name} read ${what} yet. Reconnect it on the Channels page and allow all permissions.`
    );
  }
  if (error.isRateLimitError) {
    return new HttpError(503, 'Instagram is busy. Try again in a few minutes.');
  }
  // Without a code the message is ours, not Meta's.
  return new HttpError(
    502,
    error.code === undefined
      ? `Instagram did not answer as expected (${error.status})`
      : `Instagram: ${error.userMessage ?? error.message}`
  );
}

/** Meta promises nothing but the id, so everything else may be missing or of another type. */
function toSound(row: unknown, kind: InstagramAudioKind): InstagramAudioItem | null {
  const fields = (row ?? {}) as Record<string, unknown>;
  const { audio_id: id } = fields;
  if (typeof id !== 'string' || !/^\S+$/.test(id) || id.length > ID_MAX_LENGTH) return null;

  const username = label(fields.ig_username);
  const seconds = Math.round(Number(fields.duration_in_ms) / 1000);
  return {
    id,
    title: label(fields.title),
    artist: label(fields.display_artist) ?? (username && label(`@${username}`)),
    seconds: seconds > 0 && Number.isFinite(seconds) ? seconds : null,
    cover: httpsUrl(fields.cover_artwork_thumbnail_uri) ?? httpsUrl(fields.profile_picture_url),
    previewUrl: httpsUrl(fields.download_url),
    kind,
  };
}

/** Cut to what a post can store, so a picked sound can always be saved. Never half an emoji. */
function label(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const cut = value.trim().slice(0, INSTAGRAM_SOUND_LABEL_MAX_LENGTH);
  return cut.replace(/[\uD800-\uDBFF]$/, '').trim() || null;
}

function httpsUrl(value: unknown): string | null {
  return typeof value === 'string' && /^https:\/\//i.test(value) ? value : null;
}
