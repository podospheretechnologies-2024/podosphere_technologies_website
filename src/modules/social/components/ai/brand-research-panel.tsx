'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { Sparkles } from 'lucide-react';
import { Button } from '@/shared/components/ui/button';
import { apiFetch } from '@/shared/lib/fetcher';
import type { BrandKit } from '../../config/brand-kit';
import { BRAND_RESEARCH_NOTE_MAX_LENGTH } from '../../config/brand-research';
import { useClientScopeKey } from '../../hooks/use-client-scope';
import { BRAND_RESEARCH_ROUTE, researchBrand } from '../../lib/brand-research.client';
import type { BrandResearch, BrandResearchStart } from '../../types/brand-research';
import { BrandResearchReview } from './brand-research-review';

const fieldClass =
  'border-border bg-surface h-10 w-full min-w-0 rounded-xl border px-3 text-sm outline-none';

interface Props {
  kit: BrandKit;
  /** Puts the chosen values into the form. */
  onUse: (values: Partial<BrandKit>) => void;
}

/** AI reads the client's website and posts and suggests the brand kit. It never saves. */
export function BrandResearchPanel({ kit, onUse }: Props) {
  const scopeKey = useClientScopeKey();
  const { data: start, error: startError } = useSWR<BrandResearchStart, Error>(
    [BRAND_RESEARCH_ROUTE, scopeKey],
    ([url]: [string, string]) => apiFetch<BrandResearchStart>(url),
    { revalidateOnFocus: false, shouldRetryOnError: false }
  );
  const [typed, setTyped] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [research, setResearch] = useState<BrandResearch | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const website = typed ?? start?.website ?? '';

  async function run(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    setResearch(null);
    try {
      setResearch(await researchBrand({ website, note: note.trim() || undefined }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The research did not work. Try again.');
    } finally {
      setBusy(false);
    }
  }

  function use(values: Partial<BrandKit>) {
    onUse(values);
    setResearch(null);
    const total = Object.keys(values).length;
    setMessage(
      `${total} ${total === 1 ? 'field is' : 'fields are'} in the form below. Check them, then press Save brand kit.`
    );
  }

  return (
    <div className="border-border bg-surface-muted/40 space-y-3 rounded-xl border p-3">
      <div>
        <h3 className="flex items-center gap-1.5 text-sm font-medium">
          <Sparkles className="text-ai size-4" aria-hidden /> Research with AI
        </h3>
        <p className="text-muted-foreground text-xs">
          Reads the website and recent posts, then suggests the brand kit, the main objective and the audience.
          You check everything first.
        </p>
      </div>
      {startError ? (
        <p className="text-muted-foreground text-xs">{startError.message}</p>
      ) : (
        <form onSubmit={(event) => void run(event)} className="grid gap-2 md:grid-cols-[1fr_1fr_auto] md:items-end">
          <label className="block min-w-0">
            <span className="text-muted-foreground mb-1 block text-xs font-medium">Website</span>
            <input
              required
              inputMode="url"
              autoComplete="off"
              value={website}
              placeholder="example.com"
              onChange={(event) => setTyped(event.target.value)}
              className={fieldClass}
            />
          </label>
          <label className="block min-w-0">
            <span className="text-muted-foreground mb-1 block text-xs font-medium">Note for the AI (optional)</span>
            <input
              value={note}
              maxLength={BRAND_RESEARCH_NOTE_MAX_LENGTH}
              placeholder="They want more wholesale orders"
              onChange={(event) => setNote(event.target.value)}
              className={fieldClass}
            />
          </label>
          <Button type="submit" variant="ai" disabled={busy || !start || !website.trim()}>
            {busy ? 'Reading…' : 'Research with AI'}
          </Button>
        </form>
      )}
      <div aria-live="polite" className="text-xs empty:hidden">
        {busy && <p className="text-muted-foreground">Reading the website. This can take a minute or two.</p>}
        {error && <p className="text-danger">{error}</p>}
        {message && <p className="text-muted-foreground">{message}</p>}
      </div>
      {research && (
        <BrandResearchReview research={research} kit={kit} onUse={use} onDiscard={() => setResearch(null)} />
      )}
    </div>
  );
}
