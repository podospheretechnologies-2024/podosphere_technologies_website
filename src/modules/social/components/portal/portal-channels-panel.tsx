import { ConnectChannelButton } from '@/modules/social/components/channels/connect-channel-button';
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
  canAct = true,
}: {
  organizationId: string;
  customerId: string;
  connected?: string;
  connectError?: string;
  /** False when the agency set this tab to "View only": no connect buttons. */
  canAct?: boolean;
}) {
  const integrations = await prisma.socialIntegration.findMany({
    where: { organizationId, customerId, deletedAt: null },
  });
  const hasChannels = integrations.length > 0;
  const missing = CONNECTABLE.filter(
    ({ provider }) => !integrations.some((row) => row.providerIdentifier === provider)
  );

  return (
    <>
      {connected ? (
        <div className="mb-6 rounded-lg border border-green-200 bg-green-50 p-4 text-sm font-medium text-green-800">
          Successfully connected: {connected}
        </div>
      ) : null}
      {connectError ? (
        <div
          role="alert"
          className="mb-6 rounded-lg border border-red-200 bg-red-50 p-4 text-sm font-medium text-red-800"
        >
          {connectError}
        </div>
      ) : null}

      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-2xl font-bold">Integrations</h2>
          <p className="mt-1 text-muted-foreground">
            {hasChannels
              ? 'These are the social accounts in your portal.'
              : canAct
                ? 'Connect a social account to get started.'
                : 'Your agency connects your social accounts.'}
          </p>
        </div>
        {missing.length > 0 && canAct ? (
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
          {canAct ? (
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
                  <div className="text-sm text-muted-foreground capitalize">
                    {integration.providerIdentifier}
                  </div>
                </div>
              </div>
              <PortalChannelStatus integration={integration} canAct={canAct} />
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function PortalChannelStatus({
  integration,
  canAct,
}: {
  integration: {
    id: string;
    providerIdentifier: string;
    refreshNeeded: boolean;
    disabled: boolean;
  };
  canAct: boolean;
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
      <span className="inline-flex w-fit items-center rounded-full bg-green-100 px-3 py-1 text-xs font-medium text-green-800">
        Connected
      </span>
    );
  }
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2">
      <span className="inline-flex w-fit items-center rounded-full bg-red-100 px-3 py-1 text-xs font-medium text-red-800">
        Needs reconnect
      </span>
      {canAct ? (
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
