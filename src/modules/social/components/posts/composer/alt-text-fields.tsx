'use client';

import { MessageSquareText } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { inputClass } from '@/shared/components/ui/input';
import { cn } from '@/shared/lib/cn';
import { MEDIA_ALT_TEXT_MAX_LENGTH } from '../../../config/media';
import type { PostMedia } from '../../../types/post';
import { MediaThumb } from './media-thumb';

/** What each picture shows, for people who cannot see it. Folded away until somebody wants it. */
export function AltTextFields({
  media,
  onChange,
  initiallyOpen = false,
}: {
  media: PostMedia[];
  onChange: (mediaId: string, alt: string) => void;
  initiallyOpen?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(initiallyOpen);
  const pictures = media.flatMap((item, index) =>
    item.type === 'image'
      ? [{ item, name: media.length > 1 ? `slide ${index + 1}` : 'picture' }]
      : []
  );
  if (pictures.length === 0) return null;
  const written = pictures.filter(({ item }) => item.alt?.trim()).length;

  return (
    <div className="space-y-2">
      <Button
        variant="secondary"
        size="sm"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
      >
        <MessageSquareText className="size-3.5" aria-hidden />
        Alt text ({written} of {pictures.length})
      </Button>
      {open && (
        <div id={id} className="border-border space-y-3 rounded-lg border p-3">
          <p className="text-muted-foreground text-xs">
            Say in a sentence what the picture shows. It is read out to people who cannot see it, on
            Instagram, Facebook, Threads and LinkedIn. Not on stories. It counts for this post only.
          </p>
          {pictures.map(({ item, name }) => (
            <div key={item.id} className="flex gap-3">
              <span className="bg-surface-muted relative size-14 shrink-0 overflow-hidden rounded-md">
                <MediaThumb media={item} sizes="56px" />
              </span>
              <label className="min-w-0 flex-1 space-y-1">
                <span className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="font-medium">Alt text of {name}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {item.alt?.length ?? 0}/{MEDIA_ALT_TEXT_MAX_LENGTH}
                  </span>
                </span>
                <textarea
                  value={item.alt ?? ''}
                  onChange={(event) => onChange(item.id, event.target.value)}
                  maxLength={MEDIA_ALT_TEXT_MAX_LENGTH}
                  rows={3}
                  placeholder="What this picture shows"
                  className={cn(inputClass, 'h-auto resize-y py-2')}
                />
              </label>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
