'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { Modal } from '@/shared/components/ui/modal';
import { providerLabel } from '../../lib/portal-calendar';
import type { PostLinkKind, PostSalesRow } from '../../types/post-sales';
import { count, errorText, growthCall } from './growth-api';
import { CopyButton, Empty, ErrorLine, Field, selectClass } from './growth-ui';

const LINK_NAMES: Record<PostLinkKind, string> = {
  post: 'In the post',
  bio: 'For the bio',
  dm: 'For messages',
};

interface ToolsProps {
  post: PostSalesRow;
  /** All posts on the screen, to say when a code is on more than one. */
  posts: readonly PostSalesRow[];
  storeUrl: string | null;
  canEdit: boolean;
  onChanged: () => Promise<unknown>;
  onClose: () => void;
}

/** Coupon codes and tracked links of one post. */
export function PostSalesTools({ post, posts, storeUrl, canEdit, onChanged, onClose }: ToolsProps) {
  const [code, setCode] = useState('');
  const [kind, setKind] = useState<'bio' | 'dm'>('bio');
  const [integrationId, setIntegrationId] = useState(
    (post.channels.find((c) => c.provider === 'instagram') ?? post.channels[0])?.integrationId ?? ''
  );
  const [page, setPage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
      await onChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const addCode = () =>
    run(async () => {
      await growthCall('/post-sales/codes', 'POST', { postGroup: post.postGroup, code });
      setCode('');
    });
  const removeCode = (id: string) => run(() => growthCall(`/post-sales/codes/${id}`, 'DELETE'));
  const getLink = () =>
    run(() =>
      growthCall('/post-sales/links', 'POST', {
        postGroup: post.postGroup,
        kind,
        integrationId: integrationId || undefined,
        targetUrl: page.trim() || undefined,
      })
    );
  const isShared = (text: string) =>
    posts.some((p) => p.postGroup !== post.postGroup && p.codes.some((c) => c.code === text));

  return (
    <Modal open title="Code and links" description={post.title} onClose={onClose}>
      <div className="flex flex-col gap-5">
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Coupon code</h3>
          {post.codes.length === 0 && <Empty>No code yet.</Empty>}
          <ul className="flex flex-col gap-1">
            {post.codes.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center gap-2 text-sm">
                <b className="break-all">{row.code}</b>
                {isShared(row.code) && (
                  <span className="text-muted-foreground text-xs">
                    Also on another post: an order counts for the latest one.
                  </span>
                )}
                {canEdit && (
                  <Button
                    size="sm"
                    variant="danger-ghost"
                    className="ml-auto h-7"
                    disabled={busy}
                    aria-label={`Remove code ${row.code}`}
                    onClick={() => void removeCode(row.id)}
                  >
                    Remove
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {canEdit && (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void addCode();
              }}
            >
              <Field label="Code from Shopify">
                <Input
                  value={code}
                  maxLength={64}
                  autoComplete="off"
                  className="uppercase"
                  onChange={(e) => setCode(e.target.value)}
                />
              </Field>
              <Button type="submit" disabled={busy || !code.trim()}>
                Add code
              </Button>
              <p className="text-muted-foreground w-full text-xs">
                Use a code that appears only in this post. It counts from the time the post went
                out. Press Refresh afterwards, so older orders are read again.
              </p>
            </form>
          )}
        </section>

        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Tracked links</h3>
          {post.links.length === 0 && <Empty>No links yet.</Empty>}
          <ul className="flex flex-col gap-2">
            {post.links.map((link) => {
              const channel = post.channels.find((c) => c.integrationId === link.integrationId);
              return (
                <li key={link.id} className="flex flex-col gap-0.5 text-sm">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="break-all select-all">{link.shortUrl}</span>
                    <CopyButton label="Copy" text={link.shortUrl} />
                  </span>
                  <span className="text-muted-foreground text-xs break-all">
                    {LINK_NAMES[link.kind]}
                    {channel && ` · ${providerLabel(channel.provider)}`} · {count(link.clicks)}{' '}
                    clicks · {link.targetUrl}
                  </span>
                </li>
              );
            })}
          </ul>
          {canEdit && (
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void getLink();
              }}
            >
              <div className="grid gap-2 sm:grid-cols-2">
                <Field label="Where you will use it">
                  <select
                    className={selectClass}
                    value={kind}
                    onChange={(e) => setKind(e.target.value as 'bio' | 'dm')}
                  >
                    <option value="bio">In the bio</option>
                    <option value="dm">In a message (DM)</option>
                  </select>
                </Field>
                {post.channels.length > 1 && (
                  <Field label="Channel">
                    <select
                      className={selectClass}
                      value={integrationId}
                      onChange={(e) => setIntegrationId(e.target.value)}
                    >
                      {post.channels.map((channel) => (
                        <option key={channel.integrationId} value={channel.integrationId}>
                          {providerLabel(channel.provider)} · {channel.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
              </div>
              <Field label="Page of the store (empty = home page)">
                <Input
                  type="url"
                  value={page}
                  placeholder={storeUrl ?? undefined}
                  onChange={(e) => setPage(e.target.value)}
                />
              </Field>
              <Button type="submit" className="self-start" disabled={busy}>
                Get link
              </Button>
            </form>
          )}
        </section>
        <ErrorLine error={error} />
      </div>
    </Modal>
  );
}
