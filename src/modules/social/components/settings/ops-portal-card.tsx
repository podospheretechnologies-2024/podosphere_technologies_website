'use client';

import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import useSWR from 'swr';
import { Button } from '@/shared/components/ui/button';
import { Card } from '@/shared/components/ui/card';
import { Input } from '@/shared/components/ui/input';
import { apiFetch, fetcher } from '@/shared/lib/fetcher';
import type {
  PortalCredentials,
  PortalLinkStatus,
} from '../../server/ops-portal/portal-link.service';

const API = '/api/social/ops-portal';

export function OpsPortalCard() {
  const { data: status, error: loadError, mutate } = useSWR<PortalLinkStatus>(API, fetcher);
  const [baseUrl, setBaseUrl] = useState('');
  // Held in memory only: leaving the page loses them, and they cannot be read again.
  const [secrets, setSecrets] = useState<{ apiKey: string; webhookSecret: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await mutate();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  const connect = (path: string, body?: unknown) =>
    run(async () => {
      setSecrets(null);
      const result = await apiFetch<PortalCredentials>(path, {
        method: 'POST',
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      setSecrets({ apiKey: result.apiKey, webhookSecret: result.webhookSecret });
    });

  if (loadError) return <p className="text-danger text-sm">{loadError.message}</p>;
  if (!status) return <p className="text-muted-foreground text-sm">Loading…</p>;

  return (
    <Card className="space-y-4">
      {status.portalBaseUrl ? (
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <Row label="Status" value={status.connected && status.apiKeyActive ? 'Connected' : 'Key revoked. Rotate to reconnect.'} />
          <Row label="Portal address" value={status.portalBaseUrl} />
          <Row label="API key" value={status.apiKeyPrefix ? `${status.apiKeyPrefix}…` : 'None'} />
          <Row
            label="Last event delivered"
            value={status.lastEventAt ? new Date(status.lastEventAt).toLocaleString() : 'None yet'}
          />
          {status.lastError ? <Row label="Last delivery error" value={status.lastError} /> : null}
        </dl>
      ) : (
        <p className="text-muted-foreground text-sm">
          Connect your Operations portal so both share clients, client requests, reports and
          WhatsApp chats.
        </p>
      )}

      {status.portalBaseUrl ? (
        <label className="border-border flex items-start gap-3 rounded-lg border p-3 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={status.paymentRemindersFromPortal}
            disabled={busy}
            onChange={(event) => {
              const enabled = event.target.checked;
              void run(async () => {
                await apiFetch(API, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ paymentRemindersFromPortal: enabled }),
                });
              });
            }}
          />
          <span>
            <span className="font-medium">
              Send WhatsApp payment reminders for bills mirrored from the Operations portal
            </span>
            <span className="text-muted-foreground mt-1 block">
              Off by default. When on, clients with payment reminders enabled receive WhatsApp
              messages with the amounts recorded in the portal. Check those amounts first.
            </span>
          </span>
        </label>
      ) : null}

      {secrets ? (
        <div className="border-border space-y-3 rounded-lg border p-3">
          <p className="text-sm font-medium">
            Paste these into the portal now (Admin → Integrations → Podo Social). They are not
            shown again.
          </p>
          <Secret label="Podo Social address" value={status.socialBaseUrl} />
          <Secret label="API key" value={secrets.apiKey} />
          <Secret label="Webhook secret" value={secrets.webhookSecret} />
        </div>
      ) : null}

      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void connect(API, { baseUrl: baseUrl.trim() });
        }}
      >
        <Input
          type="url"
          required
          value={baseUrl}
          onChange={(event) => setBaseUrl(event.target.value)}
          placeholder="https://portal.youragency.com"
          aria-label="Operations portal address"
          className="min-w-[16rem] flex-1"
        />
        <Button type="submit" disabled={busy}>
          {status.portalBaseUrl ? 'Reconnect' : 'Connect'}
        </Button>
      </form>

      {status.portalBaseUrl ? (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => {
              if (window.confirm('Replace the API key and webhook secret? The portal stops working until you paste the new ones.')) {
                void connect(`${API}/rotate`);
              }
            }}
          >
            Rotate key and secret
          </Button>
          <Button
            variant="danger-ghost"
            disabled={busy}
            onClick={() => {
              if (window.confirm(
                  'Disconnect the Operations portal? Clients copied from it become editable here, and no payment reminders are sent for their portal bills.'
                )) {
                void run(async () => {
                  await apiFetch(API, { method: 'DELETE' });
                  setSecrets(null);
                });
              }
            }}
          >
            Disconnect
          </Button>
        </div>
      ) : null}
      {error ? <p className="text-danger text-sm">{error}</p> : null}
    </Card>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium break-all">{value}</dd>
    </div>
  );
}

function Secret({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-1 text-sm">
      <p className="text-muted-foreground">{label}</p>
      <div className="flex items-center gap-2">
        <code className="bg-surface-muted min-w-0 flex-1 rounded-md px-2 py-1.5 text-xs break-all">
          {value}
        </code>
        <Button
          variant="secondary"
          size="sm"
          aria-label={`Copy ${label}`}
          onClick={() => {
            void navigator.clipboard.writeText(value).then(() => setCopied(true));
          }}
        >
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
    </div>
  );
}
