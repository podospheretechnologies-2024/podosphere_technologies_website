'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/shared/components/ui/button';
import { apiFetch, ApiError } from '@/shared/lib/fetcher';

type RequestRow = {
  id: string;
  type: string;
  title: string;
  detail: string | null;
  status: string;
  reply: string | null;
  createdAt: string;
};

const STATUSES = [
  { id: 'open', label: 'Open' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'done', label: 'Done' },
  { id: 'declined', label: 'Declined' },
] as const;

const REPLY_MAX_LENGTH = 2000;

function ReplyBox({
  request,
  busy,
  onSave,
}: {
  request: RequestRow;
  busy: boolean;
  onSave: (reply: string | null) => void;
}) {
  const [reply, setReply] = useState(request.reply ?? '');
  const next = reply.trim();
  return (
    <div className="space-y-2">
      <label
        htmlFor={`request-reply-${request.id}`}
        className="text-muted-foreground block text-xs font-medium"
      >
        Your reply (the client sees it in Requests)
      </label>
      <textarea
        id={`request-reply-${request.id}`}
        rows={2}
        maxLength={REPLY_MAX_LENGTH}
        value={reply}
        disabled={busy}
        onChange={(event) => setReply(event.target.value)}
        className="border-border bg-background w-full rounded-lg border px-3 py-2 text-sm"
      />
      <Button
        size="sm"
        variant="secondary"
        disabled={busy || next === (request.reply ?? '')}
        onClick={() => onSave(next || null)}
      >
        {request.reply ? 'Update reply' : 'Send reply'}
      </Button>
    </div>
  );
}

type Props = {
  clientId: string;
  active: boolean;
};

export function PortalRequestsAgency({ clientId, active }: Props) {
  const [requests, setRequests] = useState<RequestRow[]>([]);
  const [unlinkedInOpsPortal, setUnlinkedInOpsPortal] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setUnlinkedInOpsPortal(false);
    try {
      const res = await apiFetch<{ requests: RequestRow[]; unlinkedInOpsPortal: boolean }>(
        `/api/social/clients/${clientId}/portal-requests`
      );
      setRequests(res.requests);
      setUnlinkedInOpsPortal(res.unlinkedInOpsPortal);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load requests.');
    } finally {
      setLoading(false);
    }
  }, [clientId]);

  useEffect(() => {
    if (!active) return;
    void load();
  }, [active, load]);

  async function save(requestId: string, change: { status?: string; reply?: string | null }) {
    setBusyId(requestId);
    setError(null);
    try {
      const res = await apiFetch<{ request: RequestRow }>(
        `/api/social/clients/${clientId}/portal-requests?requestId=${encodeURIComponent(requestId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(change),
        }
      );
      setRequests((rows) => rows.map((row) => (row.id === requestId ? res.request : row)));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update request.');
    } finally {
      setBusyId(null);
    }
  }

  if (!active) return null;

  return (
    <div className="border-border space-y-3 border-t pt-4">
      <div>
        <p className="text-sm font-medium">Client requests</p>
        <p className="text-muted-foreground text-xs">
          Update the status and write a reply. The client sees both in their portal.
        </p>
      </div>
      {error ? <p className="text-danger text-sm">{error}</p> : null}
      {unlinkedInOpsPortal && !loading ? (
        <p className="text-warning text-xs">
          This client isn&apos;t linked in the Operations portal yet, so new requests don&apos;t
          show there. Link it in the portal: Setup &gt; Podo Social &gt; Client mapping.
        </p>
      ) : null}
      {loading ? (
        <p className="text-muted-foreground text-sm">Loading requests…</p>
      ) : requests.length === 0 ? (
        error ? null : (
          <p className="text-muted-foreground text-sm">No requests from this client yet.</p>
        )
      ) : (
        <ul className="divide-border border-border divide-y rounded-lg border">
          {requests.map((request) => (
            <li key={request.id} className="space-y-2 p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-medium">{request.title}</p>
                  <p className="text-muted-foreground text-xs">
                    {request.type} · {new Date(request.createdAt).toLocaleDateString()}
                  </p>
                  {request.detail ? (
                    <p className="text-muted-foreground mt-1 text-xs whitespace-pre-wrap">
                      {request.detail}
                    </p>
                  ) : null}
                </div>
                <select
                  className="border-border rounded-md border px-2 py-1 text-xs"
                  value={request.status}
                  disabled={busyId === request.id}
                  onChange={(event) => void save(request.id, { status: event.target.value })}
                >
                  {STATUSES.map((status) => (
                    <option key={status.id} value={status.id}>
                      {status.label}
                    </option>
                  ))}
                </select>
              </div>
              <ReplyBox
                request={request}
                busy={busyId === request.id}
                onSave={(reply) => void save(request.id, { reply })}
              />
              <Link
                href={`/dashboard/social/client-chat?chat=${clientId}&request=${request.id}`}
                className="text-primary inline-block text-xs font-medium hover:underline"
              >
                Talk about it in Client chat
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
