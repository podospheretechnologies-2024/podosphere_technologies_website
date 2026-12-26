import { NextResponse, type NextRequest } from 'next/server';
import { getCurrentUser } from '@/modules/auth/server/session';
import { socialSections } from '@/modules/social/config/navigation';
import type { PortalConnectErrorCode } from '@/modules/social/config/portal-connect';
import {
  NoAccountsError,
  NotEnoughScopesError,
  ProviderError,
} from '@/modules/social/server/integrations/core/provider.errors';
import { callbackQuerySchema } from '@/modules/social/server/integrations/integration.schema';
import {
  integrationService,
  type ConnectStarter,
} from '@/modules/social/server/integrations/integration.service';
import { startedByClient, startedByUser } from '@/modules/social/server/integrations/oauth-state';
import { PortalConnectError } from '@/modules/social/server/integrations/portal-connect-error';
import { requirePortalTab } from '@/modules/social/server/portal/portal-guard';
import { portalTabsService } from '@/modules/social/server/portal/portal-tabs.service';
import { getServerEnv } from '@/shared/lib/env';
import { getAccess } from '@/shared/server/access';
import { HttpError } from '@/shared/server/http-error';
import { getPortalSessionOrNull } from '@/shared/server/portal-session';

function toUserMessage(error: unknown): string {
  if (error instanceof HttpError || error instanceof ProviderError) {
    return error.message;
  }
  console.error(error);
  return 'Could not connect the channel. Please try again.';
}

/** The portal page shows its own text for each code, never text from the address. */
function toPortalErrorCode(error: unknown): PortalConnectErrorCode {
  if (error instanceof PortalConnectError) return error.code;
  if (error instanceof NoAccountsError) return 'no_account';
  if (error instanceof NotEnoughScopesError) return 'permissions';
  console.error(error);
  return 'failed';
}

async function signedInUser(): Promise<ConnectStarter> {
  // The workspace on screen, also with "login as owner", like the connect route.
  const { user, organization } = await getAccess();
  return { organizationId: organization.id, startedBy: startedByUser(user.id) };
}

/** The agency may have changed what this client can do since they pressed Connect. */
async function signedInClient(isReconnect: boolean): Promise<ConnectStarter> {
  const session = await requirePortalTab('channels', 'act');
  const { organizationId, customerId } = session;
  if (!isReconnect) await portalTabsService.requireConnectNew(organizationId, customerId);
  return { organizationId, customerId, startedBy: startedByClient(session) };
}

// The provider redirects the user here after they approve (or cancel) access.
export async function GET(
  request: NextRequest,
  ctx: RouteContext<'/api/social/integrations/callback/[provider]'>
) {
  const { provider } = await ctx.params;
  const query = callbackQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  const { APP_URL } = getServerEnv();
  let inPortal = false;
  let redirectUrl = new URL(socialSections.channels.href, APP_URL);

  try {
    const state = query.success
      ? await integrationService.takeConnectState(provider, query.data)
      : null;
    // A connection started in the portal is finished by the portal login, any other by the team
    // login: one browser can hold both. Without a state, go where this visitor is signed in.
    inPortal = state
      ? state.fromPortal === true
      : !(await getCurrentUser()) && Boolean(await getPortalSessionOrNull());
    if (inPortal) redirectUrl = new URL('/portal/channels', APP_URL);
    if (!query.success) {
      throw new HttpError(400, 'Invalid response from the provider');
    }

    const starter = inPortal
      ? await signedInClient(!state || Boolean(state.refreshIntegrationId))
      : await signedInUser();
    const { integrations, pendingPages } = await integrationService.completeConnect(
      state,
      query.data,
      starter
    );

    if (pendingPages) {
      // PS-01: Meta returned several Pages; the person ticks the ones to save.
      redirectUrl.searchParams.set('pickPages', provider);
    } else {
      redirectUrl.searchParams.set(
        'connected',
        inPortal ? '1' : integrations.map((integration) => integration.name).join(', ')
      );
    }
  } catch (error) {
    redirectUrl.searchParams.set(
      'error',
      inPortal ? toPortalErrorCode(error) : toUserMessage(error)
    );
  }

  return NextResponse.redirect(redirectUrl);
}
