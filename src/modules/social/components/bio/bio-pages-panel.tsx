'use client';

import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { EmptyState } from '@/shared/components/ui/empty-state';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { useBioPages } from '../../hooks/use-bio-pages';
import { usePostRights } from '../../hooks/use-client-rights';
import { useClientScope } from '../../hooks/use-client-scope';
import { replaceQueryParam } from '../../lib/query-param.client';
import type { BioPageItem } from '../../types/bio';
import { Pill } from '../growth/growth-ui';
import { BioPageEditor } from './editor/bio-page-editor';
import { InstagramGridPreview } from './grid/instagram-grid-preview';

const VIEWS = [
  { value: 'pages', label: 'Bio pages' },
  { value: 'grid', label: 'Instagram grid' },
] as const;

function PageCard({ page, onOpen }: { page: BioPageItem; onOpen: () => void }) {
  const clicks = [...page.links, ...page.items].reduce((sum, { clicks: count }) => sum + count, 0);
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="border-border bg-surface hover:border-primary/50 w-full rounded-xl border p-4 text-left transition"
      >
        <span className="flex items-center justify-between gap-2">
          <span className="truncate text-sm font-semibold">{page.title}</span>
          <Pill tone={page.published ? 'good' : 'muted'}>{page.published ? 'Live' : 'Draft'}</Pill>
        </span>
        <span className="text-muted-foreground mt-1 block truncate text-xs">/b/{page.slug}</span>
        <span className="text-muted-foreground mt-3 block text-xs tabular-nums">
          {page.views} views · {clicks} clicks
        </span>
      </button>
    </li>
  );
}

export function BioPagesPanel() {
  const view = useSearchParams().get('view') === 'grid' ? 'grid' : 'pages';
  const { data, error, mutate } = useBioPages();
  const { canDraft } = usePostRights();
  const { clients, scopeKey } = useClientScope();
  const oneClient = clients.some((client) => client.id === scopeKey);
  /** The open page (null: a new one) and the client it was opened under. */
  const [open, setOpen] = useState<{ page: BioPageItem | null; scopeKey: string } | null>(null);
  const start = (page: BioPageItem | null) => setOpen({ page, scopeKey });

  return (
    <div className="flex flex-col gap-4">
      <SegmentedControl
        label="View"
        options={VIEWS}
        value={view}
        onChange={(next) => replaceQueryParam('view', next === 'grid' ? 'grid' : null)}
      />
      {view === 'grid' && <InstagramGridPreview />}
      {/* Only hidden, so a look at the grid does not lose what is typed. */}
      <div hidden={view === 'grid'}>
        {open ? (
          <BioPageEditor
            page={open.page}
            canEdit={canDraft}
            oneClient={oneClient}
            otherClient={open.scopeKey !== scopeKey}
            onClose={() => setOpen(null)}
            onChanged={() => void mutate()}
          />
        ) : error && !data ? (
          <p className="text-danger text-sm">
            {error instanceof Error ? error.message : 'Could not load pages'}
          </p>
        ) : !data ? (
          <p className="text-muted-foreground text-sm">Loading…</p>
        ) : data.length === 0 ? (
          <EmptyState
            title="No bio pages yet"
            description="One link for the Instagram profile that shows the client’s products, posts and links."
            action={canDraft && <Button onClick={() => start(null)}>Make the first page</Button>}
          />
        ) : (
          <div className="flex flex-col gap-3">
            {canDraft && (
              <Button size="sm" className="self-start" onClick={() => start(null)}>
                New page
              </Button>
            )}
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {data.map((page) => (
                <PageCard key={page.id} page={page} onOpen={() => start(page)} />
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
