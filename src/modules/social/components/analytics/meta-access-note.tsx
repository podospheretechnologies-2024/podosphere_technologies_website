'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { apiFetch } from '@/shared/lib/fetcher';
import { SOCIAL_BASE_PATH } from '../../config/navigation';
import type { MetaAccess } from '../../types/analytics';
import { useWorkspaceRole } from '../shell/workspace-role-context';

const PROVIDER_NAMES: Record<string, string> = { instagram: 'Instagram', facebook: 'Facebook' };

/** Why a channel misses its numbers, in one sentence; null when nothing is wrong. */
export function metaAccessText(provider: string, access: MetaAccess): string | null {
  switch (access.reason) {
    case 'permission':
      return `${PROVIDER_NAMES[provider] ?? 'Meta'} insights permission is missing. Reconnect this account and approve every permission.`;
    case 'checking':
      return 'Meta is being asked which permissions this account has. This takes a few seconds.';
    case 'token':
      return 'This connection has expired. Reconnect it.';
    case 'small_account':
      return 'Meta shows audience details only for accounts with 100 or more followers.';
    case 'waiting':
      return 'No numbers from Meta yet. They can be up to 48 hours late.';
    default:
      return null;
  }
}

/** The page looks again by itself while a channel is being checked. */
export function isBeingChecked(channel: { access?: MetaAccess | null }): boolean {
  return channel.access?.reason === 'checking';
}

/** A channel that has to be reconnected, with what Meta said and a way to check again. */
export function MetaAccessNote({
  channel,
  onChecked,
}: {
  channel: { id: string; name: string; providerIdentifier: string; access?: MetaAccess | null };
  onChecked: () => void;
}) {
  const { canManageCampaigns: isAdmin } = useWorkspaceRole();
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const { access } = channel;
  const text = access ? metaAccessText(channel.providerIdentifier, access) : null;
  if (!access || !text) return null;
  const isChecking = access.reason === 'checking';

  async function checkAgain() {
    setChecking(true);
    setCheckError(null);
    try {
      await apiFetch('/api/social/analytics/meta-access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ integrationId: channel.id }),
      });
      onChecked();
    } catch (error) {
      setCheckError(error instanceof Error ? error.message : 'Could not check this channel');
    } finally {
      setChecking(false);
    }
  }

  return (
    <div
      role="status"
      className="border-warning/40 bg-warning/10 flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4"
    >
      <div className="min-w-0 space-y-1 text-sm">
        <p className="break-words">
          <span className="font-semibold">{channel.name}:</span> {text}
        </p>
        {access.missing.length > 0 && (
          <p className="text-muted-foreground text-xs break-words">
            Not approved: {access.missing.join(', ')}
          </p>
        )}
        {!isChecking && access.lastInsightError && (
          <p className="text-muted-foreground text-xs break-words">
            Meta said: {access.lastInsightError}
          </p>
        )}
        {checkError && <p className="text-danger text-xs">{checkError}</p>}
      </div>
      {isAdmin && !isChecking && (
        <div className="flex shrink-0 items-center gap-3">
          <Link href={`${SOCIAL_BASE_PATH}/channels`} className="text-sm font-medium underline">
            Open channels
          </Link>
          <Button
            variant="secondary"
            size="sm"
            disabled={checking}
            onClick={() => void checkAgain()}
          >
            {checking ? 'Checking…' : 'Check again'}
          </Button>
        </div>
      )}
    </div>
  );
}
