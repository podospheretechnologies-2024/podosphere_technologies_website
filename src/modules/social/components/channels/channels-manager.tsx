'use client';

import { Plus, Share2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { EmptyState } from '@/shared/components/ui/empty-state';
import { cn } from '@/shared/lib/cn';
import { SOCIAL_BASE_PATH } from '../../config/navigation';
import { useChannels } from '../../hooks/use-channels';
import {
  deleteChannel,
  deleteChannelWarning,
  setChannelDisabled,
  startChannelConnect,
} from '../../lib/integrations.client';
import type { AvailableProvider, ChannelItem } from '../../types/integration';
import { AdminsOnlyNotice } from '../shell/admins-only-notice';
import { useWorkspaceRole } from '../shell/workspace-role-context';
import { AddChannelDialog } from './add-channel-dialog';
import { ChannelCard, type ChannelAction } from './channel-card';
import { MetaWebhooksButton } from './meta-webhooks-button';
import { PendingPagesPicker } from './pending-pages-picker';
import { PodoCrmWhatsAppLinkCard } from './podocrm-whatsapp-link-card';
import { ProviderMark } from './provider-mark';

interface ChannelsManagerProps {
  connected?: string;
  connectError?: string;
  /** The provider whose login returned several Pages: open the Page picker (PS-01). */
  pickPages?: string;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export function ChannelsManager({ connected, connectError, pickPages }: ChannelsManagerProps) {
  const router = useRouter();
  const { canManageCampaigns } = useWorkspaceRole();
  const { data, error, isLoading, mutate } = useChannels();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(connectError ?? null);
  const [notice, setNotice] = useState<string | null>(
    connected ? `${connected} was connected successfully.` : null
  );
  const [pickerOpen, setPickerOpen] = useState(Boolean(pickPages));

  function closePicker(result: { connected: string[] } | { error: string } | null) {
    setPickerOpen(false);
    router.replace(`${SOCIAL_BASE_PATH}/channels`);
    if (result && 'connected' in result) {
      setNotice(
        result.connected.length > 0
          ? `${result.connected.join(', ')} ${result.connected.length === 1 ? 'was' : 'were'} connected.`
          : 'No Pages were connected.'
      );
      void mutate();
    } else if (result && 'error' in result) {
      setActionError(result.error);
    }
  }

  async function connect(identifier: string, refreshId?: string) {
    setActionError(null);
    setConnecting(identifier);
    try {
      await startChannelConnect(identifier, refreshId);
    } catch (connectFailure) {
      setActionError(errorMessage(connectFailure, 'Could not start the connection'));
      setConnecting(null);
    }
  }

  async function handleAction(action: ChannelAction, channel: ChannelItem) {
    if (action === 'reconnect') {
      await connect(channel.providerIdentifier, channel.id);
      return;
    }
    if (action === 'delete' && !window.confirm(deleteChannelWarning(channel.name))) {
      return;
    }

    setActionError(null);
    setNotice(null);
    setBusyId(channel.id);
    try {
      if (action === 'delete') {
        await deleteChannel(channel.id);
      } else {
        await setChannelDisabled(channel.id, !channel.disabled);
      }
      await mutate();
    } catch (actionFailure) {
      setActionError(errorMessage(actionFailure, 'Something went wrong'));
    } finally {
      setBusyId(null);
    }
  }

  function handleSelectProvider(provider: AvailableProvider) {
    if (provider.comingSoon) {
      return;
    }
    if (provider.identifier === 'whatsapp') {
      setDialogOpen(false);
      router.push(`${SOCIAL_BASE_PATH}/whatsapp`);
      return;
    }
    void connect(provider.identifier);
  }

  const channels = data?.channels ?? [];
  const providers = data?.providers ?? [];
  const stats = [
    { label: 'Connected', value: channels.length, className: 'text-foreground' },
    {
      label: 'Active',
      value: channels.filter((channel) => !channel.disabled && !channel.refreshNeeded).length,
      className: 'text-success',
    },
    {
      label: 'Need attention',
      value: channels.filter((channel) => channel.refreshNeeded).length,
      className: 'text-danger',
    },
  ];
  const hasMeta = channels.some((channel) =>
    ['facebook', 'instagram'].includes(channel.providerIdentifier)
  );
  const addButton = canManageCampaigns ? (
    <Button onClick={() => setDialogOpen(true)} disabled={!data}>
      <Plus className="size-4" />
      Add channel
    </Button>
  ) : null;

  return (
    <div className="space-y-6">
      {canManageCampaigns ? <PodoCrmWhatsAppLinkCard /> : null}
      {!canManageCampaigns ? (
        <AdminsOnlyNotice
          title="Channel connections are admin-only"
          description="You can view connected channels. Only workspace owners and admins can connect, reconnect, or remove accounts."
        />
      ) : null}

      <div className="border-border bg-surface flex flex-wrap items-center gap-x-8 gap-y-3 rounded-xl border px-5 py-4 shadow-sm">
        {stats.map((stat) => (
          <div key={stat.label}>
            <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
              {stat.label}
            </p>
            <p className={cn('text-xl font-semibold tabular-nums', stat.className)}>
              {data ? stat.value : '—'}
            </p>
          </div>
        ))}
        {addButton ? <div className="ml-auto">{addButton}</div> : null}
      </div>

      {notice && (
        <div
          role="status"
          className="border-success/40 bg-success/10 text-success rounded-lg border p-4 text-sm"
        >
          {notice}
        </div>
      )}
      {actionError && (
        <div
          role="alert"
          className="border-danger/40 bg-danger/10 text-danger rounded-lg border p-4 text-sm"
        >
          {actionError}
        </div>
      )}

      {error && !data ? (
        <EmptyState
          title="Could not load channels"
          description={errorMessage(error, '')}
          action={<Button onClick={() => mutate()}>Try again</Button>}
        />
      ) : isLoading && !data ? (
        <p className="text-muted-foreground text-sm">Loading channels…</p>
      ) : channels.length === 0 ? (
        <div className="border-border bg-surface flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-16 text-center">
          <div className="bg-primary/10 text-primary mb-5 flex size-14 items-center justify-center rounded-2xl">
            <Share2 className="size-6" />
          </div>
          <h3 className="text-lg font-semibold">No channels connected yet</h3>
          <p className="text-muted-foreground mt-2 max-w-md text-sm">
            Connect a social account to start scheduling and publishing posts to it.
          </p>
          {providers.length > 0 && (
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
              {providers.map((provider) => (
                <span
                  key={provider.identifier}
                  className="border-border flex items-center gap-2 rounded-full border py-1 pr-3 pl-1 text-xs font-medium"
                >
                  <ProviderMark identifier={provider.identifier} name={provider.name} size="sm" />
                  {provider.name}
                </span>
              ))}
            </div>
          )}
          {addButton ? <div className="mt-6">{addButton}</div> : null}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {channels.map((channel) => (
            <ChannelCard
              key={channel.id}
              channel={channel}
              busy={busyId === channel.id || connecting !== null}
              onAction={canManageCampaigns ? handleAction : undefined}
            />
          ))}
        </div>
      )}

      {canManageCampaigns && hasMeta ? <MetaWebhooksButton /> : null}

      {canManageCampaigns && pickerOpen && pickPages ? (
        <PendingPagesPicker provider={pickPages} onDone={closePicker} />
      ) : null}

      {canManageCampaigns ? (
        <AddChannelDialog
          open={dialogOpen}
          providers={data?.providers ?? []}
          connecting={connecting}
          onClose={() => setDialogOpen(false)}
          onSelect={handleSelectProvider}
        />
      ) : null}
    </div>
  );
}
