'use client';

import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import {
  BIO_LINK_LABEL_MAX_LENGTH,
  BIO_LINK_URL_MAX_LENGTH,
  BIO_PAGE_MAX_LINKS,
} from '../../../config/settings';
import type { LinkDraft } from './bio-draft';
import { clicksLabel } from './item-row';
import { ReorderList } from './reorder-list';
import type { SectionProps } from './section';

export function LinksSection({ draft, set }: SectionProps) {
  const { links } = draft;
  const change = (key: string, patch: Partial<LinkDraft>) =>
    set({ links: links.map((link) => (link.key === key ? { ...link, ...patch } : link)) });
  const add = () =>
    set({ links: [...links, { key: crypto.randomUUID(), label: '', url: '', clicks: 0 }] });

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Buttons with a link</h3>
        <Button size="sm" onClick={add} disabled={links.length >= BIO_PAGE_MAX_LINKS}>
          Add link
        </Button>
      </div>
      {links.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No links yet. Add the website, WhatsApp or a store finder.
        </p>
      ) : (
        <ReorderList
          label="Links"
          items={links}
          nameOf={(link) => link.label || 'link'}
          onChange={(next) => set({ links: next })}
        >
          {(link) => (
            <div className="flex flex-col gap-2 py-1">
              <Input
                aria-label="Button label"
                value={link.label}
                onChange={(event) => change(link.key, { label: event.target.value })}
                maxLength={BIO_LINK_LABEL_MAX_LENGTH}
                placeholder="Button label"
              />
              <Input
                aria-label="Address"
                type="url"
                value={link.url}
                onChange={(event) => change(link.key, { url: event.target.value })}
                maxLength={BIO_LINK_URL_MAX_LENGTH}
                placeholder="https://…"
              />
              <span className="text-muted-foreground text-xs">{clicksLabel(link.clicks)}</span>
            </div>
          )}
        </ReorderList>
      )}
    </div>
  );
}
