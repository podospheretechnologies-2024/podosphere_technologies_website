'use client';

import { Download, ExternalLink } from 'lucide-react';
import Image from 'next/image';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import {
  CAPTION_LANGUAGE_LABELS,
  CAPTION_LANGUAGES,
  type CaptionLanguage,
} from '../../../config/product-post';
import { QR_PNG_SIZES, REVIEW_CARD_PATH } from '../../../config/review-card';
import { opensReviewBox, parseReviewLink } from '../../../lib/review-link';
import { errorText, GROWTH_API, growthCall } from '../growth-api';
import { CopyButton, Empty, ErrorLine, Panel } from '../growth-ui';
import { Choices } from '../product-post/design-step';

const downloadClass =
  'border-border bg-surface hover:bg-surface-muted inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition';

/** True of a Maps link. */
const BUSINESS_PAGE = 'This link opens your business page; the customer taps Reviews there.';

/** The client's Google review link, with a QR code and a card to print. */
export function ReviewLinkPanel({
  reviewUrl,
  language: firstLanguage,
  canChange,
  qrWarnings,
  onSaved,
}: {
  reviewUrl: string | null;
  language: CaptionLanguage;
  canChange: boolean;
  /** What to know before the card is printed. */
  qrWarnings: readonly string[];
  onSaved: () => void;
}) {
  const [typed, setTyped] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wanted, setLanguage] = useState<CaptionLanguage | null>(null);
  const language = wanted ?? firstLanguage;
  const parsed = typed.trim() ? parseReviewLink(typed) : null;
  const isEditing = canChange && (isOpen || !reviewUrl);

  // Another link is another picture, also for the browser's memory.
  const file = (query: string) =>
    `${GROWTH_API}${REVIEW_CARD_PATH}/qr?${query}&v=${encodeURIComponent(reviewUrl?.slice(-40) ?? '')}`;

  async function save(link: string) {
    setIsSaving(true);
    setError(null);
    try {
      await growthCall(`${REVIEW_CARD_PATH}/link`, 'PUT', { link });
      setTyped('');
      setIsOpen(false);
      onSaved();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Panel title="Review link and QR code">
      <p className="text-muted-foreground text-sm">
        {reviewUrl && !opensReviewBox(reviewUrl)
          ? `Print the code or send the link. ${BUSINESS_PAGE}`
          : 'Print the code or send the link, and customers land on the box where they write a Google review.'}
      </p>
      <p className="border-warning/40 bg-warning/10 rounded-lg border p-3 text-sm">
        <span className="font-medium">Google’s rules:</span> never offer a gift or a discount for a
        review, and ask every customer, not only the happy ones.
      </p>
      {!reviewUrl && !canChange && (
        <Empty>
          No review link yet. Somebody with the “Approve” right on this client can add it.
        </Empty>
      )}
      {isEditing && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void save(typed);
          }}
        >
          <label className="text-muted-foreground flex flex-col gap-1 text-xs">
            Place ID or review link
            <Input
              value={typed}
              placeholder="https://g.page/r/…/review"
              autoComplete="off"
              aria-invalid={parsed !== null && 'problem' in parsed}
              onChange={(event) => setTyped(event.target.value)}
            />
            {parsed && 'problem' in parsed ? (
              <span className="text-danger">{parsed.problem}</span>
            ) : parsed && !opensReviewBox(parsed.url) ? (
              <span className="text-warning">
                {BUSINESS_PAGE} The link under “Ask for reviews” opens the box to write in.
              </span>
            ) : (
              <span>
                Where to find it: in the Google Business Profile, press “Ask for reviews” and copy
                the link.
              </span>
            )}
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={isSaving || !parsed || 'problem' in parsed}>
              {isSaving ? 'Saving…' : 'Save link'}
            </Button>
            {reviewUrl && (
              <Button size="sm" variant="secondary" onClick={() => setIsOpen(false)}>
                Cancel
              </Button>
            )}
          </div>
        </form>
      )}
      <ErrorLine error={error} />
      {reviewUrl && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <a
              href={reviewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary inline-flex min-w-0 items-center gap-1.5 underline"
            >
              <span className="break-all">{reviewUrl}</span>
              <ExternalLink aria-hidden className="size-3.5 shrink-0" />
            </a>
            <CopyButton label="Copy" text={reviewUrl} />
            {canChange && !isEditing && (
              <Button size="sm" variant="ghost" onClick={() => setIsOpen(true)}>
                Change
              </Button>
            )}
          </div>
          <p className="text-muted-foreground text-xs">
            Open it once and check that it shows this client’s business, before you print anything.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="border-border flex min-w-0 flex-col gap-3 rounded-lg border p-3">
              <p className="text-sm font-medium">QR code</p>
              <Image
                key={reviewUrl}
                src={file('kind=svg')}
                alt="QR code of the review link"
                width={176}
                height={176}
                unoptimized
                className="border-border rounded-lg border bg-white"
              />
              <div className="flex flex-wrap gap-2">
                <a className={downloadClass} href={file('kind=svg')} download>
                  <Download aria-hidden className="size-4" />
                  SVG
                </a>
                {QR_PNG_SIZES.map((size) => (
                  <a
                    key={size}
                    className={downloadClass}
                    href={file(`kind=png&size=${size}`)}
                    download
                  >
                    <Download aria-hidden className="size-4" />
                    PNG {size}
                  </a>
                ))}
              </div>
            </div>
            <div className="border-border flex min-w-0 flex-col gap-3 rounded-lg border p-3">
              <p className="text-sm font-medium">Card to print, A6</p>
              <Image
                key={`${reviewUrl} ${language}`}
                src={file(`kind=card&language=${language}`)}
                alt="Card with the QR code, in the colours of the brand"
                width={125}
                height={176}
                unoptimized
                className="border-border rounded-lg border"
              />
              {qrWarnings.map((warning) => (
                <p key={warning} className="text-warning text-xs">
                  {warning}
                </p>
              ))}
              <Choices
                label="Language of the card"
                options={CAPTION_LANGUAGES}
                labels={CAPTION_LANGUAGE_LABELS}
                value={language}
                onChange={setLanguage}
              />
              <div>
                <a className={downloadClass} href={file(`kind=card&language=${language}`)} download>
                  <Download aria-hidden className="size-4" />
                  PNG for printing
                </a>
              </div>
            </div>
          </div>
        </>
      )}
    </Panel>
  );
}
