import 'server-only';
import { getServerEnv } from '@/shared/lib/env';
import type { ClientScope } from '@/shared/server/client-scope';
import type { InstagramLocationResponse } from '../../../../types/instagram-location';
import { findChannelToRead, tokenToRead } from '../../channel-read';
import { graphGet } from './graph-client';
import { instagramReadError } from './instagram-audio';
import { ownPageId } from './instagram-options';

const READ_TIMEOUT_MS = 15 * 1000;
const NAME_MAX_LENGTH = 180;

const text = (value: unknown) => (typeof value === 'string' && value.trim()) || null;

/** The address of the channel's own Facebook Page. There is no way to ask for another Page. */
export async function readInstagramLocation(
  scope: ClientScope,
  integrationId: string
): Promise<InstagramLocationResponse> {
  const integration = await findChannelToRead(scope, integrationId, 'instagram', 'an Instagram');
  const pageId = ownPageId(integration.additionalSettings);
  if (!pageId) return { location: null };
  const token = await tokenToRead(integration);
  const env = getServerEnv();

  let page: { name?: unknown; location?: unknown };
  try {
    page = await graphGet(
      { version: env.META_GRAPH_VERSION, appSecret: env.META_APP_SECRET || undefined },
      pageId,
      token,
      { fields: 'name,location' },
      AbortSignal.timeout(READ_TIMEOUT_MS)
    );
  } catch (error) {
    throw instagramReadError(error, integration, 'the address of its Facebook Page');
  }

  const place = page.location;
  if (typeof place !== 'object' || place === null || Object.keys(place).length === 0) {
    return { location: null };
  }
  const { street, city, country } = place as Record<string, unknown>;
  return {
    location: {
      id: pageId,
      name: (text(page.name) ?? integration.name).slice(0, NAME_MAX_LENGTH).trim(),
      address: [text(street), text(city) ?? text(country)].filter(Boolean).join(', ') || null,
    },
  };
}
