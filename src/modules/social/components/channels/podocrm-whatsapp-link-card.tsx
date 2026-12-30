'use client';

import { History, Link2, Unlink } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Card } from '@/shared/components/ui/card';
import { Input } from '@/shared/components/ui/input';
import { useClientScope } from '../../hooks/use-client-scope';
import { usePodoCrmWhatsAppSync } from '../../hooks/use-podocrm-whatsapp-sync';
import {
  linkPodoCrmWhatsApp,
  setPodoCrmChatClient,
  setPodoCrmLeadScope,
  syncPodoCrmWhatsAppHistory,
  unlinkPodoCrmWhatsApp,
} from '../../lib/podocrm-whatsapp-sync.client';
import { ALL_CLIENTS_LEADS } from '../../types/podocrm-whatsapp-sync';

function formatWhen(iso: string | null) {
  if (!iso) return null;
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

function pingStale(iso: string | null) {
  return !iso || Date.now() - new Date(iso).getTime() > 24 * 60 * 60 * 1000;
}

function agoLabel(iso: string) {
  const hours = Math.round((Date.now() - new Date(iso).getTime()) / 3_600_000);
  if (hours < 48) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days < 14 ? `${days} days ago` : `${Math.round(days / 7)} weeks ago`;
}

export function PodoCrmWhatsAppLinkCard() {
  const { data, error, isLoading, mutate } = usePodoCrmWhatsAppSync();
  const { clients } = useClientScope();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'link' | 'unlink' | 'history' | 'scope' | 'chats' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function connect() {
    setActionError(null);
    setNotice(null);
    setBusy('link');
    try {
      const result = await linkPodoCrmWhatsApp(code);
      setCode('');
      setNotice(
        result.linked
          ? `Linked to PodoCRM${result.phoneNumberId ? ` · phone ${result.phoneNumberId}` : ''}.`
          : 'Link request completed.'
      );
      await mutate();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not link PodoCRM');
    } finally {
      setBusy(null);
    }
  }

  async function syncHistory() {
    setActionError(null);
    setNotice(null);
    setBusy('history');
    try {
      const result = await syncPodoCrmWhatsAppHistory();
      if (result.attempted === 0) {
        setNotice('No WhatsApp messages of the linked number to sync yet.');
      } else if (result.mode === 'batch') {
        setNotice(`Synced ${result.synced} message(s) to PodoCRM. Refresh CRM chats to see history.`);
      } else {
        setNotice(
          `Synced ${result.synced} outbound message(s) via echo` +
            (result.skipped ? ` (${result.skipped} skipped)` : '') +
            '. Refresh CRM chats to review.'
        );
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not sync chat history');
    } finally {
      setBusy(null);
    }
  }

  async function chooseLeads(leadScope: string) {
    if (
      leadScope === ALL_CLIENTS_LEADS &&
      !window.confirm("Send every client's new leads to this one PodoCRM company?")
    ) {
      return;
    }
    setActionError(null);
    setNotice(null);
    setBusy('scope');
    try {
      await mutate(await setPodoCrmLeadScope(leadScope), { revalidate: false });
      setNotice('Saved. New leads go to PodoCRM from now on; older ones stay here.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not save whose leads go');
    } finally {
      setBusy(null);
    }
  }

  async function chooseChats(clientId: string) {
    const name = clients.find((client) => client.id === clientId)?.name;
    if (
      clientId &&
      !window.confirm(
        `Show the WhatsApp chats of the linked number to everyone who may open ${name}'s inbox?`
      )
    ) {
      return;
    }
    setActionError(null);
    setNotice(null);
    setBusy('chats');
    try {
      await mutate(await setPodoCrmChatClient(clientId || null), { revalidate: false });
      setNotice(
        clientId
          ? `Saved. New messages show in ${name}'s inbox from now on, and replies go out through PodoCRM.`
          : 'Saved. Chats of the linked number no longer come here.'
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not save whose inbox it is');
    } finally {
      setBusy(null);
    }
  }

  async function unlink() {
    if (!window.confirm('Unlink PodoCRM WhatsApp sync for this workspace?')) {
      return;
    }
    setActionError(null);
    setNotice(null);
    setBusy('unlink');
    try {
      await unlinkPodoCrmWhatsApp();
      setNotice('PodoCRM WhatsApp sync unlinked.');
      await mutate();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not unlink');
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className="border-border space-y-4 p-5">
      <div className="flex items-start gap-3">
        <span className="bg-primary/10 text-primary flex size-10 shrink-0 items-center justify-center rounded-xl">
          <Link2 className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold">Link PodoCRM</h2>
          <p className="text-muted-foreground mt-1 text-sm leading-relaxed">
            Paste a one-time sync code from PodoCRM → Connectors → WhatsApp → PodoSocial sync
            (e.g. <code className="text-xs">PSL-9R76E-PPAD2</code>). This is not on the chat page.
            Codes expire in about 15 minutes. After linking, use <strong>Sync chat history</strong> to
            push existing Social chats into CRM. New messages continue to sync automatically.
          </p>
        </div>
      </div>

      {isLoading && <p className="text-muted-foreground text-sm">Loading link status…</p>}
      {error && (
        <p className="text-danger text-sm">
          {error instanceof Error ? error.message : 'Could not load link status'}
        </p>
      )}

      {data?.linked ? (
        <div className="bg-success/5 border-success/20 space-y-2 rounded-xl border px-4 py-3 text-sm">
          <p className="text-success font-semibold">Linked</p>
          <dl className="text-muted-foreground grid gap-1 text-xs sm:grid-cols-2">
            <div>
              <dt className="font-medium text-[11px] tracking-wide uppercase">Phone number id</dt>
              <dd className="text-foreground mt-0.5 font-mono break-all">{data.phoneNumberId}</dd>
            </div>
            <div>
              <dt className="font-medium text-[11px] tracking-wide uppercase">PodoCRM company</dt>
              <dd className="text-foreground mt-0.5 font-mono break-all">{data.podocrmCompanyId}</dd>
            </div>
            <div>
              <dt className="font-medium text-[11px] tracking-wide uppercase">Linked at</dt>
              <dd className="text-foreground mt-0.5">{formatWhen(data.linkedAt) ?? '—'}</dd>
            </div>
            <div>
              <dt className="font-medium text-[11px] tracking-wide uppercase">Last ping</dt>
              <dd
                className={
                  pingStale(data.lastPingAt) ? 'text-danger mt-0.5 font-medium' : 'text-foreground mt-0.5'
                }
              >
                {data.lastPingAt
                  ? `${formatWhen(data.lastPingAt)}${pingStale(data.lastPingAt) ? ` (Last ping ${agoLabel(data.lastPingAt)} - older than 24 h)` : ''}`
                  : 'Not yet (no ping since linking)'}
              </dd>
            </div>
          </dl>
          <label className="block pt-1">
            <span className="text-muted-foreground mb-1 block text-xs font-medium">
              Whose new leads go to PodoCRM
            </span>
            <select
              value={data.leadScope ?? ''}
              disabled={busy !== null}
              onChange={(event) => void chooseLeads(event.target.value)}
              className="border-border bg-surface h-10 w-full rounded-xl border px-3 text-sm outline-none sm:max-w-xs"
            >
              <option value="" disabled>
                Choose a client
              </option>
              {clients.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                </option>
              ))}
              {data.leadScope &&
              data.leadScope !== ALL_CLIENTS_LEADS &&
              !clients.some((client) => client.id === data.leadScope) ? (
                <option value={data.leadScope} disabled>
                  A client you can no longer see
                </option>
              ) : null}
              <option value={ALL_CLIENTS_LEADS}>All clients</option>
            </select>
          </label>
          {!data.leadScope && (
            <p className="text-warning text-xs">No leads go to PodoCRM until you choose.</p>
          )}
          <p className="text-muted-foreground text-xs leading-relaxed">
            Is the client&apos;s Facebook Page connected in PodoCRM (RockitCRM) too? Then its ad leads
            already arrive there by themselves, and there is no need to choose that client here.
          </p>
          <label className="block pt-1">
            <span className="text-muted-foreground mb-1 block text-xs font-medium">
              Whose inbox shows the WhatsApp chats of this number
              {data.chatNumberPhone ? ` (${data.chatNumberPhone})` : ''}
            </span>
            <select
              value={data.chatClientId ?? ''}
              disabled={busy !== null}
              onChange={(event) => void chooseChats(event.target.value)}
              className="border-border bg-surface h-10 w-full rounded-xl border px-3 text-sm outline-none sm:max-w-xs"
            >
              <option value="">Off: chats stay in PodoCRM only</option>
              {clients.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                </option>
              ))}
              {data.chatClientId && !clients.some((client) => client.id === data.chatClientId) ? (
                <option value={data.chatClientId} disabled>
                  A client you can no longer see
                </option>
              ) : null}
            </select>
          </label>
          <p className="text-muted-foreground text-xs leading-relaxed">
            While this is on, PodoCRM answers automatically on this number and keeps its leads. Auto
            replies and lead messages from here stay off for it, and its chats do not show in the client
            portal.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy !== null}
              onClick={() => void syncHistory()}
            >
              <History className="size-3.5" />
              {busy === 'history' ? 'Syncing history…' : 'Sync chat history'}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy !== null}
              onClick={() => void unlink()}
            >
              <Unlink className="size-3.5" />
              {busy === 'unlink' ? 'Unlinking…' : 'Unlink'}
            </Button>
          </div>
        </div>
      ) : !data ? null : (
        // PS-27a: wait for the status instead of flashing "Not linked" while it loads.
        <div className="space-y-3">
          <p className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
            Not linked
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="PSL-…"
              className="font-mono sm:max-w-xs"
              autoComplete="off"
              spellCheck={false}
            />
            <Button
              type="button"
              size="sm"
              disabled={busy !== null || code.trim().length < 8}
              onClick={() => void connect()}
            >
              {busy === 'link' ? 'Connecting…' : 'Connect'}
            </Button>
          </div>
        </div>
      )}

      {notice && <p className="text-success text-sm">{notice}</p>}
      {actionError && <p className="text-danger text-sm">{actionError}</p>}
    </Card>
  );
}
