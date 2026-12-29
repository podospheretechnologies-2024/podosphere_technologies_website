'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Card } from '@/shared/components/ui/card';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { useLeaveWarning, LEAVE_QUESTION } from '../../../hooks/use-leave-warning';
import { deleteBioPage, saveBioPage } from '../../../lib/bio-pages.client';
import type { BioPageItem } from '../../../types/bio';
import {
  emptyDraft,
  hasChanges,
  saveProblem,
  toDraft,
  toInput,
  toPreview,
  type BioDraft,
} from './bio-draft';
import { LinksSection } from './links-section';
import { LookSection } from './look-section';
import { PageSection } from './page-section';
import { PhonePreview } from './phone-preview';
import { PostsSection } from './posts-section';
import type { DraftPatch } from './section';
import { ShopSection } from './shop-section';

const SECTIONS = [
  { value: 'page', label: 'Page' },
  { value: 'look', label: 'Look' },
  { value: 'shop', label: 'Shop' },
  { value: 'posts', label: 'Shop the post' },
  { value: 'links', label: 'Links' },
] as const;
export type EditorSection = (typeof SECTIONS)[number]['value'];

export function publicUrl(slug: string): string {
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  return `${origin}/b/${slug}`;
}

function PublicLink({ slug }: { slug: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(publicUrl(slug));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard can be unavailable; the link is shown next to the button anyway.
    }
  }
  return (
    <div className="border-border bg-surface-muted/40 flex items-center gap-2 rounded-lg border p-2 pl-3 text-sm">
      <span className="text-muted-foreground min-w-0 flex-1 truncate">{publicUrl(slug)}</span>
      <Button variant="ghost" size="sm" onClick={copy}>
        {copied ? 'Copied' : 'Copy'}
      </Button>
      <a
        href={publicUrl(slug)}
        target="_blank"
        rel="noopener"
        className="border-border bg-surface hover:bg-surface-muted inline-flex h-8 items-center rounded-lg border px-3 text-sm font-medium transition"
      >
        Open
      </a>
    </div>
  );
}

interface BioPageEditorProps {
  /** Null for a new page. */
  page: BioPageItem | null;
  canEdit: boolean;
  oneClient: boolean;
  /** Another client was picked at the top while this page was open. */
  otherClient: boolean;
  onClose: () => void;
  onChanged: () => void;
  startSection?: EditorSection;
}

export function BioPageEditor({
  page,
  canEdit,
  oneClient,
  otherClient,
  onClose,
  onChanged,
  startSection = 'page',
}: BioPageEditorProps) {
  const [saved, setSaved] = useState<BioDraft>(() => (page ? toDraft(page) : emptyDraft()));
  const [draft, setDraft] = useState<BioDraft>(saved);
  const [section, setSection] = useState<EditorSection>(startSection);
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const changed = hasChanges(draft, saved);
  const problem = changed ? saveProblem(draft) : null;
  const locked = busy !== null || !canEdit || otherClient;
  useLeaveWarning(changed, { outlivesClient: true });

  function set(patch: DraftPatch) {
    setDraft((current) => ({
      ...current,
      ...(typeof patch === 'function' ? patch(current) : patch),
    }));
    // A product that was picked just now is as fresh as this moment.
    setNow(Date.now());
  }

  function close() {
    if (!changed || window.confirm(LEAVE_QUESTION)) onClose();
  }

  async function save() {
    setError(null);
    setBusy('save');
    try {
      const result = toDraft(await saveBioPage(toInput(draft), draft.id));
      // With the new ids, so the next save keeps the clicks of what was added now.
      setSaved(result);
      setDraft({ ...result, look: result.ownLook ? result.look : draft.look });
      onChanged();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save the page');
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!draft.id) return close();
    if (!window.confirm(`Delete "${saved.title}"? The public link will stop working.`)) return;
    setBusy('delete');
    try {
      await deleteBioPage(draft.id);
      onChanged();
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not delete');
      setBusy(null);
    }
  }

  const props = { draft, set, now, oneClient };
  return (
    <div className="flex flex-col gap-5 xl:flex-row xl:items-start">
      <Card className="min-w-0 flex-1 space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" onClick={close}>
            ← All pages
          </Button>
          <h2 className="min-w-0 flex-1 truncate text-base font-semibold">
            {draft.title || 'New page'}
          </h2>
          {canEdit && (
            <Button variant="danger-ghost" size="sm" onClick={remove} disabled={locked}>
              {draft.id ? 'Delete' : 'Discard'}
            </Button>
          )}
        </div>

        {saved.id && saved.published && <PublicLink slug={saved.slug} />}
        {!canEdit && (
          <p className="text-muted-foreground text-sm">
            You can look at this page. Changing it needs the right to make drafts for this client.
          </p>
        )}
        {otherClient && (
          <p role="alert" className="text-warning text-sm">
            This page belongs to another client than the one picked at the top. Switch back to save
            it.
          </p>
        )}

        <SegmentedControl
          label="Part of the page"
          options={SECTIONS}
          value={section}
          onChange={setSection}
        />
        <fieldset disabled={locked} className="min-w-0">
          {section === 'page' && <PageSection {...props} />}
          {section === 'look' && <LookSection {...props} />}
          {section === 'shop' && <ShopSection {...props} />}
          {section === 'posts' && <PostsSection {...props} />}
          {section === 'links' && <LinksSection {...props} />}
        </fieldset>

        {error && (
          <div
            role="alert"
            className="border-danger/40 bg-danger/10 text-danger rounded-lg border p-3 text-sm"
          >
            {error}
          </div>
        )}
        {canEdit && (
          <div className="border-border flex flex-wrap items-center justify-end gap-3 border-t pt-4">
            <span className="text-muted-foreground mr-auto text-sm" aria-live="polite">
              {problem ?? (changed ? 'Changes are not saved yet.' : draft.id ? 'Saved.' : '')}
            </span>
            <Button onClick={save} disabled={locked || !changed || problem !== null}>
              {busy === 'save' ? 'Saving…' : 'Save page'}
            </Button>
          </div>
        )}
      </Card>
      <div className="xl:sticky xl:top-4">
        <PhonePreview page={toPreview(draft, now)} />
      </div>
    </div>
  );
}
