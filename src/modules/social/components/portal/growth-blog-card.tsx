'use client';

import { useState } from 'react';
import type { PortalGrowthBlogItem } from '@/modules/social/server/portal/portal-growth-blogs.service';

const STATUS_LABEL: Record<string, string> = {
  draft: 'Needs you',
  changes: 'Change asked',
  approved: 'Approved',
  published: 'Published',
};

/** One blog: the client can read all of it before they decide. */
export function GrowthBlogCard({
  blog,
  canAct,
  busy,
  onDecide,
}: {
  blog: PortalGrowthBlogItem;
  canAct: boolean;
  busy: boolean;
  onDecide: (action: 'approve' | 'changes', feedback?: string) => void;
}) {
  const [note, setNote] = useState('');

  return (
    <li className="border-border bg-surface rounded-xl border p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="text-foreground font-medium">{blog.title}</p>
        <span className="bg-surface-muted text-muted-foreground rounded-full px-2 py-0.5 text-xs">
          {STATUS_LABEL[blog.status] ?? blog.status}
        </span>
      </div>
      {blog.angle ? <p className="text-muted-foreground mt-1 text-sm">{blog.angle}</p> : null}
      {blog.text ? (
        <details className="mt-2">
          <summary className="text-foreground flex min-h-10 cursor-pointer items-center text-sm font-medium underline underline-offset-2">
            Read the whole blog
          </summary>
          <div className="bg-surface-muted/50 text-foreground mt-1 rounded-lg p-4 text-sm leading-relaxed break-words whitespace-pre-wrap">
            {blog.text}
          </div>
        </details>
      ) : blog.status === 'published' ? null : (
        <p className="text-muted-foreground mt-2 text-sm">The text is not written yet.</p>
      )}
      {blog.status === 'changes' && blog.feedback ? (
        <p className="text-foreground mt-2 text-sm">Change asked: {blog.feedback}</p>
      ) : null}
      {blog.publishedUrl ? (
        <a
          href={blog.publishedUrl}
          target="_blank"
          rel="noreferrer"
          className="mt-2 inline-block text-sm underline"
        >
          Open on your website
        </a>
      ) : null}
      {canAct && ['draft', 'changes'].includes(blog.status) ? (
        <div className="mt-3 space-y-2">
          <textarea
            className="border-border w-full rounded-lg border px-3 py-2 text-sm"
            rows={2}
            maxLength={2000}
            placeholder="What should change?"
            aria-label={`What should change in ${blog.title}`}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            <button
              type="button"
              disabled={busy || !blog.text}
              onClick={() => onDecide('approve', note.trim() || undefined)}
              className="bg-foreground text-background min-h-11 w-full rounded-lg px-3 py-2 text-sm font-medium hover:opacity-90 disabled:opacity-50 sm:w-auto"
            >
              Approve
            </button>
            <button
              type="button"
              disabled={busy || !note.trim()}
              onClick={() => onDecide('changes', note.trim())}
              className="border-border text-foreground hover:bg-surface-muted min-h-11 w-full rounded-lg border px-3 py-2 text-sm font-medium disabled:opacity-50 sm:w-auto"
            >
              Ask for changes
            </button>
          </div>
        </div>
      ) : null}
    </li>
  );
}
