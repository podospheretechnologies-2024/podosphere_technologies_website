'use client';

import { Input } from '@/shared/components/ui/input';
import { BIO_BLOCK_LABELS } from '../../../config/bio';
import {
  BIO_PAGE_HEADLINE_MAX_LENGTH,
  BIO_PAGE_SLUG_MAX_LENGTH,
  BIO_PAGE_TITLE_MAX_LENGTH,
} from '../../../config/settings';
import type { SectionProps } from './section';
import { ReorderList } from './reorder-list';

export function PageSection({ draft, set }: SectionProps) {
  return (
    <div className="space-y-5">
      <label className="block space-y-1.5 text-sm font-medium">
        <span>Title</span>
        <Input
          value={draft.title}
          onChange={(event) => set({ title: event.target.value })}
          maxLength={BIO_PAGE_TITLE_MAX_LENGTH}
          placeholder="e.g. Acme Store"
        />
      </label>

      <label className="block space-y-1.5 text-sm font-medium">
        <span>Headline</span>
        <Input
          value={draft.headline}
          onChange={(event) => set({ headline: event.target.value })}
          maxLength={BIO_PAGE_HEADLINE_MAX_LENGTH}
          placeholder="A short tagline shown under the title"
        />
      </label>

      <label className="block space-y-1.5 text-sm font-medium">
        <span>Address of the page</span>
        <span className="flex items-center gap-2">
          <span className="text-muted-foreground text-sm">/b/</span>
          <Input
            value={draft.slug}
            onChange={(event) => set({ slug: event.target.value })}
            maxLength={BIO_PAGE_SLUG_MAX_LENGTH}
            placeholder="acme (leave blank to auto-generate)"
          />
        </span>
      </label>

      <div className="space-y-1.5">
        <h3 className="text-sm font-medium">Order on the page</h3>
        <ReorderList
          label="Order on the page"
          items={draft.layout.map((block) => ({ key: block, block }))}
          nameOf={({ block }) => BIO_BLOCK_LABELS[block]}
          onChange={(blocks) => set({ layout: blocks.map(({ block }) => block) })}
          canRemove={false}
        >
          {({ block }) => <span className="text-sm">{BIO_BLOCK_LABELS[block]}</span>}
        </ReorderList>
        <p className="text-muted-foreground text-xs">A part without anything in it is not shown.</p>
      </div>

      <div className="space-y-3">
        <label className="flex items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={draft.published}
            onChange={(event) => set({ published: event.target.checked })}
            className="size-4"
          />
          Published (publicly visible)
        </label>
        <label className="flex items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={!draft.noindex}
            onChange={(event) => set({ noindex: !event.target.checked })}
            className="size-4"
          />
          Google may show this page in search results
        </label>
      </div>
    </div>
  );
}
