import 'server-only';
import type { SocialIntegration } from '@/generated/prisma/client';
import { customerIdAllowed, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { ProviderError, TransientProviderError } from '../../core/provider.errors';
import { integrationRepository } from '../../integration.repository';
import { integrationService } from '../../integration.service';
import { PINTEREST_API_URL, pinterestErrorMessage } from './pinterest-api';

/*
 * Reads for somebody who is looking at a screen: one try and a short wait, unlike publishing. What
 * Pinterest answers is shown and not stored, as its developer guidelines ask.
 */
const READ_TIMEOUT_MS = 15 * 1000;

/** The Pinterest channel with this id, or a 404 when it is outside the scope. */
export async function findPinterestChannel(
  scope: ClientScope,
  integrationId: string
): Promise<SocialIntegration> {
  const integration = await integrationRepository.findById(scope.organizationId, integrationId);
  if (!integration || !customerIdAllowed(scope, integration.customerId)) {
    throw new HttpError(404, 'Channel not found');
  }
  if (integration.providerIdentifier !== 'pinterest') {
    throw new HttpError(400, 'This is not a Pinterest channel');
  }
  return integration;
}

function mustReconnect(integration: SocialIntegration): HttpError {
  return new HttpError(409, `${integration.name} must be reconnected on the Channels page`);
}

async function accessTokenOf(integration: SocialIntegration): Promise<string> {
  if (integration.refreshNeeded) throw mustReconnect(integration);
  try {
    return await integrationService.getAccessToken(integration);
  } catch (error) {
    if (error instanceof TransientProviderError) throw new HttpError(502, error.message);
    if (error instanceof ProviderError) throw mustReconnect(integration);
    throw error;
  }
}

export type PinterestGet = <T>(path: string, params: Record<string, string>) => Promise<T>;

/** GET requests as this channel; all of them together get one time limit. */
export async function pinterestReader(integration: SocialIntegration): Promise<PinterestGet> {
  const accessToken = await accessTokenOf(integration);
  const signal = AbortSignal.timeout(READ_TIMEOUT_MS);

  return async <T>(path: string, params: Record<string, string>): Promise<T> => {
    let response: Response;
    let body: string;
    try {
      response = await fetch(`${PINTEREST_API_URL}${path}?${new URLSearchParams(params)}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal,
      });
      body = await response.text();
    } catch {
      throw new HttpError(502, 'Pinterest could not be reached. Try again in a moment.');
    }

    if (response.status === 401) throw mustReconnect(integration);
    if (response.status === 429) {
      throw new HttpError(503, 'Pinterest is busy. Try again in a few minutes.');
    }
    if (!response.ok) {
      throw new HttpError(
        502,
        pinterestErrorMessage(body) ?? `Pinterest did not answer as expected (${response.status})`
      );
    }
    try {
      return JSON.parse(body) as T;
    } catch {
      throw new HttpError(502, 'Pinterest sent an answer that could not be read');
    }
  };
}
