import { ConnectChannelButton } from '@/modules/social/components/channels/connect-channel-button';
import { PortalPagePicker } from '@/modules/social/components/portal/portal-page-picker';
import { providerLabel } from '@/modules/social/lib/portal-calendar';
import { prisma } from '@/shared/lib/prisma';

const CONNECTABLE = [
  { provider: 'facebook', label: 'Connect Facebook' },
  { provider: 'instagram', label: 'Connect Instagram' },
];

export async function PortalChannelsPanel({
  organizationId,
  customerId,
  connected,
  connectError,
  pagesToPick = [],
  pickProvider,
  canAct = true,
  canConnectNew = false,
  connectWorksHere = true,
}: {
  organizationId: string;
  customerId: string;
  connected?: boolean;
  connectError?: string | null;
  /** Accounts waiting for the client's choice after the platform sent more than one. */
  pagesToPick?: { internalId: string; name: string; username: string | null }[];
  /** The provider they belong to. */
  pickProvider?: string;
  /** False when the agency set this tab to "View only": no buttons at all. */
  canAct?: boolean;
  /** The agency lets this client add new accounts (Portal control). */
  canConnectNew?: boolean;
  /** False on an agency's own address: a connection cannot be finished there. */
  connectWorksHere?: boolean;
}) {
  const integrations = await prisma.socialIntegration.findMany({
    where: { organizationId, customerId, deletedAt: null },
  });
  const hasChannels = integrations.length > 0;
  const canAdd = canAct && canConnectNew;
  const canReconnect = canAct && connectWorksHere;
  const missing =
    canAdd && connectWorksHere
      ? CONNECTABLE.filter(
          ({ provider }) => !integrations.some((row) => row.providerIdentifier === provider)
        )
      : [];
  const askAgency =
    !connectWorksHere &&
    (canAdd || (canAct && integrations.some((row) => row.refreshNeeded && !row.disabled)));

  return (
    <>
      {connected ? (
        <div className="mb-6 rounded-lg border border-success/40 bg-success/10 p-4 text-sm font-medium text-success">
          Your account is connected.
        </div>
      ) : null}
      {connectError ? (
        <div
          role="alert"
          className="mb-6 rounded-lg border border-danger/40 bg-danger/10 p-4 text-sm font-medium text-danger"
        >
          {connectError}
        </div>
      ) : null}
      {pagesToPick.length > 0 ? <PortalPagePicker pages={pagesToPick} provider={pickProvider} /> : null}

      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-2xl font-bold">Connected accounts</h2>
          <p className="mt-1 text-muted-foreground">
            {hasChannels
              ? 'These are the social accounts in your portal.'
              : missing.length > 0
                ? 'Connect a social account to get started.'
                : 'Your agency connects your social accounts.'}
          </p>
          {askAgency ? (
            <p className="mt-1 text-sm text-muted-foreground">
              Accounts cannot be connected from this address. Ask your agency to do it for you.
            </p>
          ) : null}
        </div>
        {missing.length > 0 ? (
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            {missing.map(({ provider, label }) => (
              <ConnectChannelButton
                key={provider}
                provider={provider}
                label={label}
                className="min-h-11 w-full rounded-lg bg-foreground px-4 py-2 text-sm font-medium text-background transition hover:opacity-90 sm:w-auto"
              />
            ))}
          </div>
        ) : null}
      </div>

      {!hasChannels ? (
        <div className="rounded-xl border border-border bg-surface p-12 text-center">
          <h3 className="mb-1 text-lg font-medium text-foreground">No channels connected</h3>
          <p className="mb-4 text-muted-foreground">No social media accounts are connected yet.</p>
          {missing.length > 0 ? (
            <ConnectChannelButton
              provider="facebook"
              label="Connect Account"
              className="inline-flex rounded-lg bg-foreground px-4 py-2 text-sm font-medium text-background transition hover:opacity-90"
            />
          ) : null}
        </div>
      ) : (
        <div className="grid gap-4 sm:gap-6 md:grid-cols-2">
          {integrations.map((integration) => (
            <div
              key={integration.id}
              className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 sm:flex-row sm:items-center sm:justify-between sm:p-6"
            >
              <div className="flex min-w-0 items-center gap-4">
                {integration.picture ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={integration.picture}
                    alt=""
                    className="h-12 w-12 shrink-0 rounded-full border border-border"
                  />
                ) : (
                  <div className="h-12 w-12 shrink-0 rounded-full bg-surface-muted" />
                )}
                <div className="min-w-0">
                  <div className="truncate font-semibold text-foreground">{integration.name}</div>
                  <div className="text-sm text-muted-foreground">
                    {providerLabel(integration.providerIdentifier)}
                  </div>
                </div>
              </div>
              <PortalChannelStatus integration={integration} canReconnect={canReconnect} />
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function PortalChannelStatus({
  integration,
  canReconnect,
}: {
  integration: {
    id: string;
    providerIdentifier: string;
    refreshNeeded: boolean;
    disabled: boolean;
  };
  canReconnect: boolean;
}) {
  if (integration.disabled) {
    return (
      <span className="inline-flex w-fit items-center rounded-full bg-surface-muted px-3 py-1 text-xs font-medium text-muted-foreground">
        Paused by your agency
      </span>
    );
  }
  if (!integration.refreshNeeded) {
    return (
      <span className="inline-flex w-fit items-center rounded-full bg-success/10 px-3 py-1 text-xs font-medium text-success">
        Connected
      </span>
    );
  }
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2">
      <span className="inline-flex w-fit items-center rounded-full bg-danger/10 px-3 py-1 text-xs font-medium text-danger">
        Needs reconnect
      </span>
      {canReconnect ? (
        <ConnectChannelButton
          provider={integration.providerIdentifier}
          refreshId={integration.id}
          label="Reconnect"
          className="min-h-11 rounded-lg bg-foreground px-4 py-2 text-sm font-medium text-background transition hover:opacity-90"
        />
      ) : null}
    </div>
  );
}
