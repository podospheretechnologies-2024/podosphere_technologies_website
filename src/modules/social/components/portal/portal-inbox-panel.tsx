'use client';

import { useState } from 'react';
import { formatDayTime } from '@/modules/social/lib/portal-calendar';
import { cn } from '@/shared/lib/cn';
import { apiFetch, ApiError } from '@/shared/lib/fetcher';
import { MessageMedia } from '../inbox/message-media';
import type {
  PortalInboxMessageRow,
  PortalInboxSummary,
  PortalInboxThreadDetail,
  PortalInboxThreadRow,
  PortalInboxView,
} from '@/modules/social/server/portal/portal-inbox.service';
import { LoadError } from './load-error';

function platformLabel(platform: string): string {
  if (platform === 'instagram') return 'Instagram';
  if (platform === 'facebook') return 'Facebook';
  if (platform === 'website') return 'Website';
  return platform;
}

function kindLabel(kind: PortalInboxThreadRow['kind']): string {
  if (kind === 'comment') return 'Comment';

  return 'Message';
}

const EMPTY: Record<PortalInboxView, string> = {
  all: 'No messages yet. Comments and messages from your accounts show here by themselves.',
  waiting: 'Nobody is waiting for an answer.',
  closed: 'No closed chats.',
};

const VIEWS: { id: PortalInboxView; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'waiting', label: 'Waiting' },
  { id: 'closed', label: 'Closed' },
];

export function PortalInboxPanel({
  data,
  canAct = false,
}: {
  data: PortalInboxSummary;
  /** True when the agency set Inbox to "Can act". */
  canAct?: boolean;
}) {
  const [threads, setThreads] = useState(data.threads);
  const [counts, setCounts] = useState(data.counts);
  const [view, setView] = useState<PortalInboxView>('all');
  const [loadingView, setLoadingView] = useState(false);
  const [viewFailed, setViewFailed] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<PortalInboxThreadDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function openView(next: PortalInboxView) {
    setView(next);
    setLoadingView(true);
    setViewFailed(false);
    closeThread();
    try {
      const summary = await apiFetch<PortalInboxSummary>(`/api/portal/inbox?view=${next}`);
      setThreads(summary.threads);
      setCounts(summary.counts);
    } catch {
      setViewFailed(true);
    } finally {
      setLoadingView(false);
    }
  }

  async function openThread(threadId: string) {
    setSelectedId(threadId);
    setLoading(true);
    setError(null);
    setReplyText('');
    try {
      const payload = await apiFetch<PortalInboxThreadDetail>(`/api/portal/inbox/${threadId}`);
      setDetail(payload);
    } catch (err) {
      setDetail(null);
      setError(err instanceof ApiError ? err.message : 'Could not load thread');
    } finally {
      setLoading(false);
    }
  }

  function closeThread() {
    setSelectedId(null);
    setDetail(null);
    setError(null);
    setReplyText('');
  }

  async function sendReply() {
    if (!selectedId || !canAct) return;
    const text = replyText.trim();
    if (!text) return;

    setSending(true);
    setError(null);
    try {
      const res = await apiFetch<{
        thread: PortalInboxThreadRow;
        message: PortalInboxMessageRow;
      }>(`/api/portal/inbox/${selectedId}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });

      if (threads.some((row) => row.id === res.thread.id && row.awaitingReply)) {
        setCounts((current) => ({ ...current, waiting: Math.max(0, current.waiting - 1) }));
      }
      setThreads((rows) =>
        rows.map((row) => (row.id === res.thread.id ? { ...row, ...res.thread } : row))
      );
      setDetail((current) =>
        current && current.id === res.thread.id
          ? {
              ...current,
              ...res.thread,
              messages: [...current.messages, res.message],
            }
          : current
      );
      setReplyText('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send reply.');
    } finally {
      setSending(false);
    }
  }

  const messages: PortalInboxMessageRow[] = detail?.messages ?? [];

  return (
    <>
      <div className="mb-8">
        <h2 className="text-foreground text-2xl font-bold">Inbox</h2>
        <p className="text-muted-foreground mt-1">
          {canAct
            ? 'Comments and messages from your accounts. Open one to read and answer it.'
            : 'Comments and messages from your accounts.'}
        </p>
      </div>

      <div role="group" aria-label="Show messages" className="mb-4 flex flex-wrap gap-2">
        {VIEWS.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={view === option.id}
            disabled={loadingView}
            onClick={() => void openView(option.id)}
            className={cn(
              'min-h-10 rounded-full border px-4 text-sm font-medium',
              view === option.id
                ? 'border-foreground bg-foreground text-background'
                : 'border-border bg-surface text-foreground hover:bg-surface-muted'
            )}
          >
            {option.label} {counts[option.id]}
          </button>
        ))}
      </div>

      {viewFailed ? (
        <LoadError message="Could not load your messages." onRetry={() => void openView(view)} />
      ) : loadingView ? (
        <div className="border-border bg-surface text-muted-foreground rounded-xl border p-12 text-center">
          Loading…
        </div>
      ) : threads.length === 0 ? (
        <div className="border-border bg-surface text-muted-foreground rounded-xl border p-12 text-center">
          {EMPTY[view]}
        </div>
      ) : (
        <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          <ul
            className={`divide-border border-border bg-surface max-h-[70vh] divide-y overflow-x-hidden overflow-y-auto rounded-xl border ${
              selectedId ? 'hidden lg:block' : 'block'
            }`}
          >
            {threads.map((thread) => {
              const active = thread.id === selectedId;
              return (
                <li key={thread.id}>
                  <button
                    type="button"
                    onClick={() => void openThread(thread.id)}
                    className={`flex min-h-14 w-full flex-col gap-1 px-4 py-3 text-left transition-colors ${
                      active ? 'bg-surface-muted' : 'hover:bg-surface-muted'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-foreground min-w-0 truncate text-sm font-medium">
                        {thread.contactName || 'Unknown contact'}
                      </p>
                      <span className="text-muted-foreground shrink-0 text-xs">
                        {formatDayTime(data.timeZone, thread.lastMessageAt)}
                      </span>
                    </div>
                    <p className="text-muted-foreground line-clamp-2 text-sm">
                      {thread.preview || 'No preview'}
                    </p>
                    <div className="text-muted-foreground mt-1 flex flex-wrap items-center gap-2 text-xs">
                      <span className="bg-surface-muted text-foreground rounded-full px-2 py-0.5 font-medium">
                        {platformLabel(thread.platform)}
                      </span>
                      <span className="bg-surface-muted text-foreground rounded-full px-2 py-0.5 font-medium">
                        {kindLabel(thread.kind)}
                      </span>
                      {thread.awaitingReply ? (
                        <span className="bg-warning/10 text-warning rounded-full px-2 py-0.5 font-medium">
                          Waiting for a reply
                          {thread.unreadCount > 1 ? ` · ${thread.unreadCount}` : ''}
                        </span>
                      ) : null}
                      {thread.closed ? (
                        <span className="border-border rounded-full border px-2 py-0.5">
                          Closed
                        </span>
                      ) : null}
                    </div>
                  </button>
                </li>
              );
            })}
            {counts[view] > threads.length ? (
              <li className="text-muted-foreground px-4 py-3 text-xs">
                The newest {threads.length} of {counts[view]} are shown.
              </li>
            ) : null}
          </ul>

          <div
            className={`border-border bg-surface min-w-0 rounded-xl border ${
              selectedId ? 'block' : 'hidden lg:block'
            }`}
          >
            {!selectedId ? (
              <div className="text-muted-foreground p-8 text-center text-sm">
                Select a conversation to read the messages.
              </div>
            ) : loading ? (
              <div className="text-muted-foreground p-8 text-center text-sm">Loading…</div>
            ) : error && !detail ? (
              <div className="text-danger p-8 text-center text-sm">{error}</div>
            ) : detail ? (
              <div className="flex h-full min-h-[280px] flex-col">
                <div className="border-border flex items-start justify-between gap-3 border-b px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-foreground truncate text-sm font-semibold">
                      {detail.contactName || 'Unknown contact'}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {platformLabel(detail.platform)} · {kindLabel(detail.kind)}
                      {detail.closed ? ' · Closed' : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={closeThread}
                    className="text-muted-foreground hover:text-foreground min-h-10 shrink-0 px-2 text-sm font-medium lg:hidden"
                  >
                    Back
                  </button>
                </div>

                <div className="max-h-[50vh] flex-1 space-y-3 overflow-x-hidden overflow-y-auto px-4 py-4">
                  {messages.length === 0 ? (
                    <p className="text-muted-foreground text-sm">No messages in this chat.</p>
                  ) : (
                    messages.map((message) => {
                      const outbound = message.direction === 'outbound';
                      return (
                        <div
                          key={message.id}
                          className={`flex ${outbound ? 'justify-end' : 'justify-start'}`}
                        >
                          <div
                            className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${
                              outbound
                                ? 'bg-foreground text-background'
                                : 'bg-surface-muted text-foreground'
                            }`}
                          >
                            <MessageMedia media={message.media} />
                            {message.body ? (
                              <p className="break-words whitespace-pre-wrap">{message.body}</p>
                            ) : null}
                            <p
                              className={`mt-1 text-[10px] ${
                                outbound ? 'text-background/70' : 'text-muted-foreground'
                              }`}
                            >
                              {formatDayTime(data.timeZone, message.createdAt)}
                            </p>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {canAct ? (
                  <div className="border-border border-t px-4 py-3">
                    {error ? <p className="text-danger mb-2 text-sm">{error}</p> : null}
                    <label className="text-muted-foreground block text-xs font-medium">
                      Reply
                      <textarea
                        className="border-border text-foreground mt-1 w-full rounded-lg border px-3 py-2 text-sm"
                        rows={3}
                        value={replyText}
                        onChange={(event) => setReplyText(event.target.value)}
                        placeholder="Write a reply…"
                        maxLength={8000}
                        disabled={sending}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => void sendReply()}
                      disabled={sending || !replyText.trim()}
                      className="bg-foreground text-background mt-2 min-h-11 w-full rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-50"
                    >
                      {sending ? 'Sending…' : 'Send reply'}
                    </button>
                  </div>
                ) : (
                  <div className="border-border text-muted-foreground border-t px-4 py-3 text-xs">
                    You can read this. Ask your team if you want to answer here.
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      )}
    </>
  );
}
