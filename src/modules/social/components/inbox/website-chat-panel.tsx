'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Card } from '@/shared/components/ui/card';
import { EmptyState } from '@/shared/components/ui/empty-state';
import { Input } from '@/shared/components/ui/input';
import { WEBSITE_CHAT_KEEP_DAYS, WEBSITE_CHAT_NAME_MAX } from '../../config/website-chat';
import { useWebsiteChannels } from '../../hooks/use-website-chat';
import { errorText } from '../../lib/inbox.client';
import {
  cleanWebsiteChannel,
  createWebsiteChannel,
  newWebsiteChannelKey,
  removeWebsiteChannel,
  setWebsiteChannelActive,
  siteName,
  WEBSITE_CHANNELS_MAX,
  WEBSITE_URL_MAX,
  websiteChannelProblem,
} from '../../lib/website-chat.client';
import type {
  SaveWebsiteChannelInput,
  WebsiteChannelItem,
  WebsiteChannelWithKey,
} from '../../types/website-chat';
import { ErrorLine, Field } from './inbox-fields';

export function WebsiteChatPanel() {
  const { data, error, mutate, clientId } = useWebsiteChannels();

  if (!clientId) {
    return (
      <EmptyState
        title="Pick a client to set up its website chat"
        description="Choose one client at the top. Every client has its own websites."
      />
    );
  }
  if (!data) {
    return error ? (
      <EmptyState
        title="Could not load the website chat"
        description={errorText(error, 'Something went wrong')}
        action={
          <Button variant="secondary" onClick={() => void mutate()}>
            Try again
          </Button>
        }
      />
    ) : (
      <p role="status" className="text-muted-foreground py-10 text-center text-sm">
        Loading website chat…
      </p>
    );
  }
  // Another client means another key box and form, so start fresh.
  return (
    <WebsiteChannels
      key={clientId}
      clientId={clientId}
      channels={data.channels}
      canEdit={data.canEdit}
      refresh={async () => void (await mutate())}
    />
  );
}

function WebsiteChannels({
  clientId,
  channels,
  canEdit,
  refresh,
}: {
  clientId: string;
  channels: WebsiteChannelItem[];
  canEdit: boolean;
  refresh: () => Promise<void>;
}) {
  // The key lives only here, so it is gone when the page is left.
  const [shown, setShown] = useState<WebsiteChannelWithKey | null>(null);
  const [adding, setAdding] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const none = channels.length === 0;
  const canAdd = canEdit && !shown && channels.length < WEBSITE_CHANNELS_MAX;

  async function change(id: string, action: () => Promise<unknown>) {
    setBusyId(id);
    setError(null);
    try {
      await action();
      await refresh();
    } catch (err) {
      setError(errorText(err, 'Could not save'));
    } finally {
      setBusyId(null);
    }
  }

  function makeNewKey(channel: WebsiteChannelItem) {
    const question = `Make a new key for “${channel.name}”? The old key stops working at once, so the chat on ${siteName(channel.siteUrl)} is off until the new key is in the website’s server settings.`;
    if (window.confirm(question)) {
      void change(channel.id, async () => setShown(await newWebsiteChannelKey(channel)));
    }
  }

  function remove(channel: WebsiteChannelItem) {
    const question = `Remove “${channel.name}”? Visitors of ${siteName(channel.siteUrl)} can no longer write to your team, and the key stops working for good. Chats that are already in your inbox stay until they are ${WEBSITE_CHAT_KEEP_DAYS} days old.`;
    if (window.confirm(question)) {
      void change(channel.id, async () => {
        await removeWebsiteChannel(channel);
        if (shown?.id === channel.id) setShown(null);
      });
    }
  }

  return (
    <div className="space-y-4">
      {!canEdit && (
        <p className="text-muted-foreground text-sm">
          You can look at these settings. Only admins can change them.
        </p>
      )}
      {shown && <KeyBox key={shown.key} channel={shown} onDone={() => setShown(null)} />}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-60">
            <h2 className="text-base font-semibold">Website chat</h2>
            <p className="text-muted-foreground max-w-prose text-sm">
              {none
                ? 'People who visit the website can write to your team. Their chats show in this inbox, next to Instagram and Facebook, and they read your answer on the website. The website needs a server of its own: the person who looks after it puts in the key you get here.'
                : `Visitors of these websites can write to your team. Each chat is deleted ${WEBSITE_CHAT_KEEP_DAYS} days after its last message.`}
            </p>
          </div>
          {canAdd && !none && !adding && (
            <Button size="sm" onClick={() => setAdding(true)}>
              Add website
            </Button>
          )}
        </div>
        {error && <ErrorLine>{error}</ErrorLine>}
        {none && !canEdit && (
          <p className="text-muted-foreground text-sm">No website is set up for this client yet.</p>
        )}
        {!none && (
          <ul aria-label="Websites" className="divide-border divide-y">
            {channels.map((channel) => (
              <ChannelRow
                key={channel.id}
                channel={channel}
                canEdit={canEdit}
                busy={busyId !== null}
                onToggle={() =>
                  void change(channel.id, () => setWebsiteChannelActive(channel, !channel.active))
                }
                onNewKey={() => makeNewKey(channel)}
                onRemove={() => remove(channel)}
              />
            ))}
          </ul>
        )}
        {canAdd && (none || adding) && (
          <ChannelForm
            onCancel={none ? undefined : () => setAdding(false)}
            onSave={async (input) => {
              setShown(await createWebsiteChannel(clientId, input));
              setAdding(false);
              await refresh();
            }}
          />
        )}
        {channels.length >= WEBSITE_CHANNELS_MAX && canEdit && (
          <p className="text-muted-foreground text-sm">
            You have {WEBSITE_CHANNELS_MAX} websites, the most a client can have.
          </p>
        )}
      </Card>
    </div>
  );
}

function ChannelRow({
  channel,
  canEdit,
  busy,
  onToggle,
  onNewKey,
  onRemove,
}: {
  channel: WebsiteChannelItem;
  canEdit: boolean;
  busy: boolean;
  onToggle: () => void;
  onNewKey: () => void;
  onRemove: () => void;
}) {
  const { name, siteUrl, keyPrefix, recentChats, active } = channel;
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1 basis-60 space-y-1">
        <h3 className="text-sm font-medium [overflow-wrap:anywhere]">{name}</h3>
        <p className="text-muted-foreground text-sm [overflow-wrap:anywhere]">
          {siteName(siteUrl)}
        </p>
        <p className="text-muted-foreground text-xs">
          {recentChats === 1 ? '1 chat' : `${recentChats} chats`} in the last 30 days · Key starts
          with <code>{keyPrefix}…</code>
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {canEdit ? (
          <>
            <label className="flex min-h-8 items-center gap-2 pr-2 text-sm">
              <input
                type="checkbox"
                role="switch"
                checked={active}
                disabled={busy}
                onChange={onToggle}
                className="accent-primary size-4"
              />
              Visitors can write
              <span className="sr-only">: {name}</span>
            </label>
            <Button
              size="sm"
              variant="ghost"
              aria-label={`New key for ${name}`}
              disabled={busy}
              onClick={onNewKey}
            >
              New key
            </Button>
            <Button
              size="sm"
              variant="danger-ghost"
              aria-label={`Remove ${name}`}
              disabled={busy}
              onClick={onRemove}
            >
              Remove
            </Button>
          </>
        ) : (
          <p className="text-sm">{active ? 'Visitors can write' : 'Switched off'}</p>
        )}
      </div>
    </li>
  );
}

function ChannelForm({
  onSave,
  onCancel,
}: {
  onSave: (input: SaveWebsiteChannelInput) => Promise<void>;
  onCancel?: () => void;
}) {
  const [name, setName] = useState('');
  const [siteUrl, setSiteUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const input = { name, siteUrl };
    const problem = websiteChannelProblem(input);
    setError(problem);
    if (problem || saving) return;
    setSaving(true);
    try {
      await onSave(cleanWebsiteChannel(input));
    } catch (err) {
      setError(errorText(err, 'Could not save'));
      setSaving(false);
    }
  }

  return (
    <form
      noValidate
      aria-label="New website"
      className="border-border space-y-4 border-t pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" hint="Only your team sees it.">
          <Input
            value={name}
            maxLength={WEBSITE_CHAT_NAME_MAX}
            placeholder="Main website"
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <Field label="Website address">
          <Input
            type="url"
            inputMode="url"
            value={siteUrl}
            maxLength={WEBSITE_URL_MAX}
            placeholder="https://example.com"
            onChange={(event) => setSiteUrl(event.target.value)}
          />
        </Field>
      </div>
      {error && <ErrorLine>{error}</ErrorLine>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={saving}>
          {saving ? 'Creating…' : 'Create website chat'}
        </Button>
        {onCancel && (
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

function KeyBox({ channel, onDone }: { channel: WebsiteChannelWithKey; onDone: () => void }) {
  const [copied, setCopied] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // It takes the place of the pressed button, and is only here once.
  useEffect(() => headingRef.current?.focus(), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(channel.key);
      setCopied('Copied.');
    } catch {
      setCopied('Could not copy. Select the key and copy it yourself.');
    }
  }

  return (
    <section
      aria-labelledby="website-key-title"
      className="space-y-3 rounded-xl border border-amber-500/50 bg-amber-500/10 p-5"
    >
      <h2
        id="website-key-title"
        ref={headingRef}
        tabIndex={-1}
        className="text-base font-semibold [overflow-wrap:anywhere] outline-none"
      >
        Key for {channel.name}
      </h2>
      <p className="text-sm">
        Copy this key now. It is shown only once. It goes into the website’s server settings, never
        into the page.
      </p>
      <code className="border-border bg-surface block rounded-lg border px-3 py-2 text-sm break-all select-all">
        {channel.key}
      </code>
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => void copy()}>Copy key</Button>
        <Button variant="secondary" onClick={onDone}>
          Done
        </Button>
        <p role="status" className="text-sm">
          {copied}
        </p>
      </div>
    </section>
  );
}
