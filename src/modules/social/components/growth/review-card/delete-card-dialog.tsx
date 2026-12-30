'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Modal } from '@/shared/components/ui/modal';
import { REVIEW_CARD_PATH } from '../../../config/review-card';
import type { ReviewCardPictures } from '../../../types/review-card';
import { errorText, growthCall, useGrowth } from '../growth-api';
import { ErrorLine } from '../growth-ui';

const pictures = (count: number) => (count === 1 ? '1 picture' : `${count} pictures`);

/** What happens to the pictures, and the offer to delete those that nothing needs. */
export function PicturesQuestion({
  found,
  failed,
  isTicked,
  onTick,
}: {
  /** Undefined while they are counted. */
  found: ReviewCardPictures | undefined;
  failed: boolean;
  isTicked: boolean;
  onTick: (isTicked: boolean) => void;
}) {
  if (failed) return <p>Its pictures could not be checked just now, so they stay.</p>;
  if (!found) return <p role="status">Looking for its pictures…</p>;
  const { total, unused } = found;
  const used = total - unused;
  if (total === 0) return <p>It has no pictures in the media library any more.</p>;
  return (
    <>
      {unused > 0 && (
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            className="accent-primary mt-0.5 size-5 shrink-0"
            checked={isTicked}
            onChange={(event) => onTick(event.target.checked)}
          />
          <span>
            <span className="font-medium">Delete the pictures as well</span>
            <span className="text-muted-foreground block">
              {pictures(unused)} with the customer’s words {unused === 1 ? 'is' : 'are'} in the
              media library and in no post.
            </span>
          </span>
        </label>
      )}
      {used > 0 && (
        <p>
          {pictures(used)} with the customer’s words {used === 1 ? 'is' : 'are'} in a post and{' '}
          {used === 1 ? 'stays' : 'stay'}.
        </p>
      )}
    </>
  );
}

/** Asks before a card is deleted. Mounted for one card at a time. */
export function DeleteCardDialog({
  cardId,
  onClose,
  onDeleted,
}: {
  cardId: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const path = `${REVIEW_CARD_PATH}/${cardId}`;
  const { data, error: countError } = useGrowth<ReviewCardPictures>(path);
  const [isTicked, setIsTicked] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setIsDeleting(true);
    setError(null);
    try {
      await growthCall(`${path}${isTicked ? '?pictures=unused' : ''}`, 'DELETE');
      onDeleted();
      onClose();
    } catch (failure) {
      setError(errorText(failure));
      setIsDeleting(false);
    }
  }

  return (
    <Modal open title="Delete this review?" onClose={onClose}>
      <div className="flex flex-col gap-4 text-sm">
        <p>
          The words and the proof that the customer agreed go away. The posts made from them stay.
        </p>
        <PicturesQuestion
          found={data}
          failed={Boolean(countError)}
          isTicked={isTicked}
          onTick={setIsTicked}
        />
        <p className="text-muted-foreground">
          If the customer took the yes back, delete the posts in the Calendar and on the channels
          first.
        </p>
        <ErrorLine error={error} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={isDeleting || (!data && !countError)}
            onClick={() => void remove()}
          >
            {isDeleting ? 'Deleting…' : 'Delete'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
