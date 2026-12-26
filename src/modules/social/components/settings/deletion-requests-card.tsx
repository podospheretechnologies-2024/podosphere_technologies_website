'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { Button } from '@/shared/components/ui/button';
import { Card } from '@/shared/components/ui/card';
import { apiFetch, fetcher } from '@/shared/lib/fetcher';
import type { DeletionChannelItem, DeletionRequestsResponse } from '../../types/deletion-request';

const API = '/api/social/settings/data-deletion';

const postCount = (count: number) => `${count} post${count === 1 ? '' : 's'}`;

/** Settings → Data deletion: confirm or decline requests sent with the public form. */
export function DeletionRequestsCard() {
  const { data, error: loadError, mutate } = useSWR<DeletionRequestsResponse>(API, fetcher);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function decide(
    id: string,
    body: { action: 'decline' } | { action: 'confirm'; channelIds: string[] }
  ) {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`${API}/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      setConfirmingId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      await mutate();
      setBusy(false);
    }
  }

  if (loadError) return <p className="text-danger text-sm">{loadError.message}</p>;
  if (!data) return <p className="text-muted-foreground text-sm">Loading…</p>;

  return (
    <Card className="space-y-4">
      {data.requests.length === 0 ? (
        <p className="text-muted-foreground text-sm">No open requests.</p>
      ) : (
        <p className="text-muted-foreground text-sm">
          Anyone can send this form with any email, so check with the person first. Nothing is
          deleted until you confirm.
        </p>
      )}
      {error ? (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      ) : null}
      {data.requests.map((request) => (
        <div key={request.id} className="border-border space-y-3 rounded-lg border p-3 text-sm">
          <div>
            <p className="font-medium break-all">{request.email}</p>
            <p className="text-muted-foreground text-xs">
              Sent {new Date(request.createdAt).toLocaleString()}
              {request.workspaceName ? ` · Workspace name given: ${request.workspaceName}` : ''}
            </p>
          </div>
          {confirmingId === request.id ? (
            <ConfirmDeletion
              channels={data.channels}
              busy={busy}
              onCancel={() => setConfirmingId(null)}
              onConfirm={() =>
                void decide(request.id, {
                  action: 'confirm',
                  channelIds: data.channels.map((channel) => channel.id),
                })
              }
            />
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {request.confirmed ? (
                <p className="text-muted-foreground">Confirmed. The data is being deleted.</p>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => void decide(request.id, { action: 'decline' })}
                >
                  Decline
                </Button>
              )}
              <Button
                variant="danger-ghost"
                size="sm"
                disabled={busy}
                onClick={() => setConfirmingId(request.id)}
              >
                {request.confirmed ? 'Try again' : 'Confirm…'}
              </Button>
            </div>
          )}
        </div>
      ))}
    </Card>
  );
}

function ConfirmDeletion({
  channels,
  busy,
  onCancel,
  onConfirm,
}: {
  channels: DeletionChannelItem[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const total = channels.reduce((sum, channel) => sum + channel.posts, 0);
  return (
    <div role="alert" className="border-danger/40 bg-danger/10 space-y-3 rounded-lg border p-3">
      {channels.length === 0 ? (
        <p>There are no Facebook or Instagram channels to delete. This only closes the request.</p>
      ) : (
        <>
          <p className="font-medium">
            Delete {channels.length} channel{channels.length === 1 ? '' : 's'} and{' '}
            {postCount(total)} of all clients in this workspace for good?
          </p>
          <ul className="list-disc space-y-0.5 pl-5">
            {channels.map((channel) => (
              <li key={channel.id}>
                {channel.name} ({channel.provider === 'instagram' ? 'Instagram' : 'Facebook'}):{' '}
                {postCount(channel.posts)}
              </li>
            ))}
          </ul>
          <p>
            This includes scheduled posts, drafts and saved numbers. It cannot be undone, and
            connecting again does not bring them back.
          </p>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" disabled={busy} onClick={onCancel}>
          Go back
        </Button>
        <Button variant="danger-ghost" size="sm" disabled={busy} onClick={onConfirm}>
          {busy ? 'Working…' : channels.length === 0 ? 'Close request' : 'Delete for good'}
        </Button>
      </div>
    </div>
  );
}
