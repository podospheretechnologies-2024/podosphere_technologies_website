'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { useClientScope } from '../../hooks/use-client-scope';
import type { SourceLink } from '../../lib/insights';
import { useWorkspaceRole } from '../shell/workspace-role-context';

/**
 * Opens a page for one client. The pages behind it follow the client switcher, so when another client
 * (or "All clients") is selected, the switcher is moved first. `clientId` null keeps the selection.
 */
export function SourceLinkButton({
  link,
  clientId,
  variant = 'secondary',
}: {
  link: SourceLink;
  clientId: string | null;
  variant?: 'primary' | 'secondary';
}) {
  const router = useRouter();
  const { selectedClientId, setSelectedClientId } = useClientScope();
  const { canManageCampaigns } = useWorkspaceRole();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  if (link.adminOnly && !canManageCampaigns) {
    return <span className="text-muted-foreground text-xs">Ask an admin</span>;
  }

  async function open() {
    setBusy(true);
    setFailed(false);
    try {
      if (clientId && clientId !== selectedClientId) await setSelectedClientId(clientId);
      router.push(link.href);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <Button size="sm" variant={variant} disabled={busy} onClick={() => void open()} className="whitespace-nowrap">
        {link.label}
      </Button>
      {failed && <span className="text-danger text-xs">Could not switch client. Try again.</span>}
    </span>
  );
}
