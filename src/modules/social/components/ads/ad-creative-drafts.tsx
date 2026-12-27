'use client';

import useSWR from 'swr';
import { fetcher } from '@/shared/lib/fetcher';
import { useClientScopeKey } from '../../hooks/use-client-scope';
import type { AdCreativeDraftItem } from '../../server/ads/creative-helper.service';
import { CopyButton } from '../growth/growth-ui';

export const AD_CREATIVE_API_ROUTE = '/api/social/ads/creative-helper';

/** The texts the AI wrote for this ad account, to read and copy. Nothing here goes to Meta. */
export function AdCreativeDrafts({ accountId }: { accountId: string }) {
  const scopeKey = useClientScopeKey();
  const { data } = useSWR([AD_CREATIVE_API_ROUTE, scopeKey], ([url]) =>
    fetcher<{ drafts: AdCreativeDraftItem[] }>(url)
  );
  const drafts = (data?.drafts ?? []).filter((draft) => draft.adAccountExternalId === accountId);
  if (!drafts.length) return null;

  return (
    <details className="border-b border-[#DADDE1] bg-white px-3 py-2 text-[12px]">
      <summary className="cursor-pointer font-semibold">
        AI ad drafts ({drafts.length}): copy what you like, nothing is published
      </summary>
      <div className="mt-2 flex max-h-80 flex-col gap-3 overflow-y-auto">
        {drafts.map((draft) => (
          <section key={draft.id}>
            <h4 className="font-semibold">
              {draft.adSetName ?? 'Whole account'} ·{' '}
              {new Date(draft.createdAt).toLocaleDateString('en-IN', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                timeZone: 'Asia/Kolkata',
              })}
            </h4>
            <ul className="mt-1 grid gap-2 md:grid-cols-3">
              {draft.variations.map((variation, index) => (
                <li key={index} className="rounded border border-[#DADDE1] p-2">
                  <p className="font-semibold">{variation.headline}</p>
                  <p className="my-1 whitespace-pre-wrap">{variation.primaryText}</p>
                  <CopyButton label="Copy" text={`${variation.headline}\n${variation.primaryText}`} />
                </li>
              ))}
            </ul>
            {draft.imagePrompt && <p className="mt-1">Image idea: {draft.imagePrompt}</p>}
          </section>
        ))}
      </div>
    </details>
  );
}
