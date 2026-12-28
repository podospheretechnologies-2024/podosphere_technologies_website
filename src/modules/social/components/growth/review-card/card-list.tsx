'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { instantDayLabel } from '@/shared/lib/day-label';
import { MAX_STARS, REVIEW_CARD_PATH, REVIEW_SOURCE_LABELS } from '../../../config/review-card';
import type { ReviewCardItem } from '../../../types/review-card';
import { errorText, growthCall } from '../growth-api';
import { Empty, ErrorLine, Panel } from '../growth-ui';

/** What was saved before, with who agreed to it, when and how. */
export function CardList({
  cards,
  canDelete,
  onDeleted,
}: {
  cards: readonly ReviewCardItem[];
  canDelete: boolean;
  onDeleted: () => void;
}) {
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function remove(card: ReviewCardItem) {
    if (
      !window.confirm(
        'Delete these words and the proof that the customer agreed? The posts made from them stay. If the customer took the yes back, delete those in the Calendar and on the channels too.'
      )
    ) {
      return;
    }
    setDeletingId(card.id);
    setError(null);
    try {
      await growthCall(`${REVIEW_CARD_PATH}/${card.id}`, 'DELETE');
      onDeleted();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <Panel title="Earlier cards and their consent">
      {cards.length === 0 && <Empty>No review was saved as a post yet.</Empty>}
      <ErrorLine error={error} />
      {cards.length > 0 && (
        <ul className="divide-border divide-y text-sm">
          {cards.map((card) => (
            <li key={card.id} className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0">
              <p className="break-words">“{card.text}”</p>
              <p className="text-muted-foreground text-xs">
                {[
                  card.firstName || 'No name',
                  REVIEW_SOURCE_LABELS[card.source],
                  card.rating ? `${card.rating} of ${MAX_STARS}` : null,
                  `${card.drafts} ${card.drafts === 1 ? 'draft' : 'drafts'}, ${instantDayLabel(card.createdAt)}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-muted-foreground min-w-0 text-xs break-words">
                  Consent confirmed by {card.consentBy ?? 'a former user'} on{' '}
                  {instantDayLabel(card.consentAt)}
                  {card.consentNote ? `: ${card.consentNote}` : ', without a note'}
                </p>
                {canDelete && (
                  <Button
                    size="sm"
                    variant="danger-ghost"
                    disabled={deletingId !== null}
                    onClick={() => void remove(card)}
                  >
                    {deletingId === card.id ? 'Deleting…' : 'Delete'}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
