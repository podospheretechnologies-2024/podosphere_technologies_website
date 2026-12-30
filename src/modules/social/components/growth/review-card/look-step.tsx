'use client';

import { ImagePlus, X } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import {
  CAPTION_LANGUAGE_LABELS,
  CAPTION_LANGUAGES,
  PICTURE_FORMATS,
  PRODUCT_LOOK_LABELS,
  PRODUCT_LOOKS,
  type CaptionLanguage,
  type ProductLook,
} from '../../../config/product-post';
import {
  REVIEW_CARD_PATH,
  REVIEW_LAYOUT_LABELS,
  REVIEW_LAYOUTS,
  type ReviewLayout,
} from '../../../config/review-card';
import type { PostMedia } from '../../../types/post';
import { MediaPicker } from '../../posts/composer/media-picker';
import { Choices } from '../product-post/design-step';
import { PicturePreview } from '../product-post/picture-preview';

export interface ReviewDesign {
  layout: ReviewLayout;
  look: ProductLook;
  language: CaptionLanguage;
  photo: PostMedia | null;
}

/** Step 3: how the pictures look, with a live preview. */
export function LookStep({
  design,
  onDesign,
  request,
  brandReady,
  clientId,
}: {
  design: ReviewDesign;
  onDesign: (change: Partial<ReviewDesign>) => void;
  /** What the server needs to draw the picture. */
  request: object;
  brandReady: boolean;
  /** Uploads from here belong to this client. */
  clientId: string | null;
}) {
  const [isPicking, setIsPicking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const { photo } = design;
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <span className="text-muted-foreground text-xs">Layout</span>
          <Choices
            label="Layout"
            tiles
            options={REVIEW_LAYOUTS}
            labels={REVIEW_LAYOUT_LABELS}
            value={design.layout}
            onChange={(layout) => onDesign({ layout })}
          />
        </div>
        {design.layout === 'photo' && (
          <div className="flex flex-col gap-1.5">
            <span className="text-muted-foreground text-xs">Photo (optional)</span>
            <div className="flex flex-wrap items-center gap-2">
              {photo && (
                <Image
                  src={photo.url}
                  alt="The chosen photo"
                  width={56}
                  height={56}
                  unoptimized
                  className="border-border size-14 rounded-lg border object-cover"
                />
              )}
              <Button size="sm" variant="secondary" onClick={() => setIsPicking(true)}>
                <ImagePlus aria-hidden className="size-4" />
                {photo ? 'Change' : 'Choose a photo'}
              </Button>
              {photo && (
                <Button size="sm" variant="ghost" onClick={() => onDesign({ photo: null })}>
                  <X aria-hidden className="size-4" />
                  Take out
                </Button>
              )}
            </div>
            {notice && <p className="text-danger text-xs">{notice}</p>}
            <p className="text-muted-foreground text-xs">
              Of the product, or of the customer if they agreed to that too.
            </p>
            <MediaPicker
              open={isPicking}
              alreadySelected={[]}
              clientId={clientId}
              onePictureFor="the review"
              onClose={() => setIsPicking(false)}
              onInsert={([media]) => {
                const isImage = media?.type === 'image';
                setNotice(media && !isImage ? 'Pick a picture, not a video.' : null);
                if (isImage) onDesign({ photo: media });
              }}
            />
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <span className="text-muted-foreground text-xs">Look</span>
          <Choices
            label="Look"
            options={PRODUCT_LOOKS}
            labels={PRODUCT_LOOK_LABELS}
            value={design.look}
            onChange={(look) => onDesign({ look })}
          />
          {!brandReady && (
            <p className="text-warning text-xs">
              The brand kit has no logo or colours yet.{' '}
              <Link href="/dashboard/social/ai" className="underline">
                Add them
              </Link>{' '}
              and they show up here.
            </p>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-muted-foreground text-xs">Language of the words around it</span>
          <Choices
            label="Language"
            options={CAPTION_LANGUAGES}
            labels={CAPTION_LANGUAGE_LABELS}
            value={design.language}
            onChange={(language) => onDesign({ language })}
          />
          <p className="text-muted-foreground text-xs">The review itself is never translated.</p>
        </div>
      </div>
      {/* Widths that give the three shapes about the same height. */}
      <div className="grid min-w-0 grid-cols-2 items-start gap-3 sm:grid-cols-[1.42fr_1fr_1.19fr]">
        {PICTURE_FORMATS.map((format) => (
          <div
            key={format}
            className={cn('min-w-0', format === 'feed' && 'col-span-2 sm:col-span-1')}
          >
            <PicturePreview
              format={format}
              name="the review"
              request={request}
              path={REVIEW_CARD_PATH}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
