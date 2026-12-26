'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { apiFetch } from '@/shared/lib/fetcher';
import type { ClientApprovalSettings } from '@/modules/social/types/client';

function posts(count: number): string {
  return `${count} post${count === 1 ? '' : 's'}`;
}

/** What happens to the posts of today, before the switch is changed. */
function confirmText(settings: ClientApprovalSettings, clientName: string): string {
  if (settings.since === null) {
    const planned =
      settings.scheduled > 0
        ? `${posts(settings.scheduled)} already scheduled will still go out as planned.`
        : 'Nothing is scheduled right now.';
    return `Turn on client approval for ${clientName}? From now on, new posts only go out after the client says yes. ${planned}`;
  }
  const waiting =
    settings.waiting > 0
      ? ` ${posts(settings.waiting)} waiting for the client will not be published by this: they keep waiting, and your team can approve them.`
      : '';
  return `Turn off client approval for ${clientName}? From now on, your team's own yes schedules a post.${waiting}`;
}

/** Owner / admin switch: does this client approve posts before they go out? */
export function ClientApprovalControl({
  clientId,
  clientName,
  canApprove,
}: {
  clientId: string;
  clientName: string;
  /** The portal's Calendar tab lets this client act. */
  canApprove: boolean;
}) {
  const url = `/api/social/clients/${clientId}/client-approval`;
  const [settings, setSettings] = useState<ClientApprovalSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch<ClientApprovalSettings>(url)
      .then((loaded) => {
        if (!cancelled) setSettings(loaded);
      })
      // Members without the owner or admin role do not get this switch.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (!settings) return null;
  const on = settings.since !== null;

  async function change(enabled: boolean) {
    if (!settings || enabled === on) return;
    if (!window.confirm(confirmText(settings, clientName))) return;
    setSaving(true);
    setError(null);
    try {
      setSettings(
        await apiFetch<ClientApprovalSettings>(url, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled }),
        })
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save the approval setting.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-3">
      <div>
        <h2 className="font-medium">Client approval</h2>
        <p className="text-muted-foreground text-sm">
          Who gives the last yes before a post goes out: your team, or this client in the portal.
        </p>
      </div>
      <div className="border-border bg-surface flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
        <div className="max-w-2xl space-y-1">
          <p className="text-sm font-medium">Client approves posts before they go out</p>
          <p className="text-muted-foreground text-xs">
            {on
              ? `On since ${new Date(settings.since!).toLocaleString()}. A post without an answer is never published.`
              : "Off: your team's approval schedules a post, and the client is not asked."}
          </p>
          <p className="text-muted-foreground text-xs">
            {on
              ? `${posts(settings.scheduled)} scheduled before that, or approved, will go out as planned.`
              : `${posts(settings.scheduled)} scheduled now will still go out as planned when you turn this on.`}
            {settings.waiting > 0 ? ` ${posts(settings.waiting)} waiting for the client.` : ''}
          </p>
          {settings.activeLogins === 0 ? (
            <p className="text-danger text-xs">
              This client has no active portal login, so nobody could approve.{' '}
              <Link href="/dashboard/social/clients" className="underline">
                Add one in Clients → Portal access
              </Link>
            </p>
          ) : !canApprove ? (
            <p className="text-danger text-xs">
              The client cannot approve yet: set the Calendar tab above to &quot;Can act&quot;.
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-danger text-xs">
              {error}
            </p>
          ) : null}
        </div>
        <SegmentedControl
          label="Client approval"
          options={[
            { value: 'off', label: 'Off' },
            { value: 'on', label: 'On' },
          ]}
          value={on ? 'on' : 'off'}
          disabled={saving}
          onChange={(next) => void change(next === 'on')}
        />
      </div>
    </section>
  );
}
