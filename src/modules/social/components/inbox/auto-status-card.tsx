'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Card } from '@/shared/components/ui/card';
import { Modal } from '@/shared/components/ui/modal';
import { cn } from '@/shared/lib/cn';
import { autoReplyBlocker, errorText, formatDateTime } from '../../lib/inbox.client';
import type { InboxAutoOverview } from '../../types/inbox';
import { PlatformMark } from './chat-avatar';
import { Chip, ErrorLine } from './inbox-fields';

export function AutoStatusCard({
  overview,
  onSwitch,
}: {
  overview: InboxAutoOverview;
  onSwitch: (enabled: boolean) => Promise<void>;
}) {
  const { settings, clientName, canEdit } = overview;
  const { enabled, enabledAt } = settings;
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const blocker = autoReplyBlocker(overview);
  const activeRules = overview.rules.filter((rule) => rule.active);
  const aiRules = activeRules.filter((rule) => rule.replyWith === 'ai_send');

  async function switchTo(next: boolean) {
    setSaving(true);
    setError(null);
    try {
      await onSwitch(next);
      setConfirming(false);
    } catch (err) {
      setError(errorText(err, 'Could not save'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span
            className={cn(
              'rounded-full px-3 py-1 text-sm font-semibold',
              enabled ? 'bg-emerald-700 text-white' : 'bg-surface-muted text-muted-foreground'
            )}
          >
            {enabled ? 'On' : 'Off'}
          </span>
          <div>
            <h2 className="text-base font-semibold">Auto replies for {clientName}</h2>
            <p className="text-muted-foreground text-sm">
              {enabled
                ? `Real people get these replies.${enabledAt ? ` On since ${formatDateTime(enabledAt)}.` : ''}`
                : 'Nothing is sent by itself.'}
            </p>
          </div>
        </div>
        {canEdit && (
          <Button
            variant={enabled ? 'secondary' : 'primary'}
            disabled={saving}
            onClick={() => {
              setError(null);
              if (enabled) void switchTo(false);
              else setConfirming(true);
            }}
          >
            {enabled ? (saving ? 'Turning off…' : 'Turn off') : 'Turn on'}
          </Button>
        )}
      </div>
      {error && !confirming && <ErrorLine>{error}</ErrorLine>}
      {enabled && blocker && <p className="text-warning text-sm">No replies go out. {blocker}</p>}
      <AccountList channels={overview.channels} />

      <Modal
        open={confirming}
        title={`Turn on auto replies for ${clientName}?`}
        onClose={() => setConfirming(false)}
      >
        <div className="space-y-4 text-sm">
          <p>
            Real people who write to these accounts will get these replies. Nobody checks them
            first, except AI drafts, which wait for your team.
          </p>
          <AccountList channels={overview.channels} />
          <p>
            {activeRules.length === 1 ? '1 rule is on.' : `${activeRules.length} rules are on.`}
            {aiRules.length > 0 &&
              ` In ${aiRules.length === 1 ? 'one of them' : `${aiRules.length} of them`} the AI answers by itself.`}
          </p>
          {blocker && <p className="text-warning">{blocker}</p>}
          {error && <ErrorLine>{error}</ErrorLine>}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button disabled={saving || blocker !== null} onClick={() => void switchTo(true)}>
              {saving ? 'Turning on…' : 'Turn on auto replies'}
            </Button>
          </div>
        </div>
      </Modal>
    </Card>
  );
}

function AccountList({ channels }: { channels: InboxAutoOverview['channels'] }) {
  if (channels.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        No Instagram or Facebook account is connected for this client.
      </p>
    );
  }
  return (
    <ul aria-label="Accounts that answer" className="flex flex-wrap gap-2">
      {channels.map((channel) => (
        <li
          key={channel.id}
          className="border-border flex max-w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm"
        >
          <PlatformMark platform={channel.platform} />
          <span className="truncate">{channel.name}</span>
          {channel.needsReconnect && <Chip tone="warning">Needs reconnect</Chip>}
        </li>
      ))}
    </ul>
  );
}
