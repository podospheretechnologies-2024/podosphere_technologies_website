'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { instantDayLabel } from '@/shared/lib/day-label';
import { MAX_STARS, REVIEW_SOURCE_LABELS } from '../../../config/review-card';
import type { ReviewCardItem } from '../../../types/review-card';
import { Empty, Panel } from '../growth-ui';
import { DeleteCardDialog } from './delete-card-dialog';

/** What was saved before, with who agreed to it, when and how. */
export function CardList({
  cards,
  canDraft,
  onDeleted,
}: {
  cards: readonly ReviewCardItem[];
  /** May read all of it and delete it. */
  canDraft: boolean;
  onDeleted: () => void;
}) {
  const [deletingId, setDeletingId] = useState<string | null>(null);

  return (
    <Panel title="Earlier cards and their consent">
      {cards.length === 0 && <Empty>No review was saved as a post yet.</Empty>}
      {cards.length > 0 && (
        <ul className="divide-border divide-y text-sm">
          {cards.map((card) => (
            <li key={card.id} className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0">
              {card.text === null ? (
                <p className="text-muted-foreground">
                  From a private message. Only people who can make drafts see the words.
                </p>
              ) : (
                <p className="break-words">“{card.text}”</p>
              )}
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
                  {card.consentNote ? `: ${card.consentNote}` : canDraft ? ', without a note' : ''}
                </p>
                {canDraft && (
                  <Button size="sm" variant="danger-ghost" onClick={() => setDeletingId(card.id)}>
                    Delete
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {deletingId && (
        <DeleteCardDialog
          cardId={deletingId}
          onClose={() => setDeletingId(null)}
          onDeleted={onDeleted}
        />
      )}
    </Panel>
  );
}
