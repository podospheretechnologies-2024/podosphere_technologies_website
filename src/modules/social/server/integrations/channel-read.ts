import 'server-only';
import type { SocialIntegration } from '@/generated/prisma/client';
import { customerIdAllowed, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { ProviderError, TransientProviderError } from './core/provider.errors';
import { integrationRepository } from './integration.repository';
import { integrationService } from './integration.service';

/* For routes that read live from a platform while somebody is looking at a screen. */

/** The channel with this id, or a 404 when it is outside the scope. `kind` is e.g. "a Pinterest". */
export async function findChannelToRead(
  scope: ClientScope,
  integrationId: string,
  providerIdentifier: string,
  kind: string
): Promise<SocialIntegration> {
  const integration = await integrationRepository.findById(scope.organizationId, integrationId);
  if (!integration || !customerIdAllowed(scope, integration.customerId)) {
    throw new HttpError(404, 'Channel not found');
  }
  if (integration.providerIdentifier !== providerIdentifier) {
    throw new HttpError(400, `This is not ${kind} channel`);
  }
  return integration;
}

export function mustReconnect(integration: SocialIntegration): HttpError {
  return new HttpError(409, `${integration.name} must be reconnected on the Channels page`);
}

export async function tokenToRead(integration: SocialIntegration): Promise<string> {
  if (integration.refreshNeeded) throw mustReconnect(integration);
  try {
    return await integrationService.getAccessToken(integration);
  } catch (error) {
    if (error instanceof TransientProviderError) throw new HttpError(502, error.message);
    if (error instanceof ProviderError) throw mustReconnect(integration);
    throw error;
  }
}
