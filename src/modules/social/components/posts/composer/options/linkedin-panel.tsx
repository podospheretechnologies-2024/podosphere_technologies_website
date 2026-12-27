import { Input } from '@/shared/components/ui/input';
import { LINKEDIN_DOCUMENT_TITLE_MAX_LENGTH } from '../../../../config/channel-options';
import { POST_MAX_MEDIA } from '../../../../config/posts';
import {
  LINKEDIN_DOCUMENT_MAX_PAGES,
  LINKEDIN_DOCUMENT_MIN_IMAGES,
  LINKEDIN_MAX_IMAGES,
  LINKEDIN_MAX_TEXT_LENGTH,
} from '../../../../config/publish-rules/linkedin';
import { countVideos } from '../../../../config/publish-rules/types';
import { PanelFrame } from './panel-frame';
import type { ChannelOptionsPanelProps } from './panel-props';

/** Extra fields of a post on a LinkedIn profile or company page. */
export function LinkedInPanel({
  value,
  onChange,
  integration,
  media,
  disabled,
}: ChannelOptionsPanelProps<'linkedin'>) {
  const canSwipe = countVideos(media) === 0 && media.length >= LINKEDIN_DOCUMENT_MIN_IMAGES;
  // Stays visible once it is on, so it can be switched off after images were removed.
  if (!canSwipe && !value.asDocument) return null;

  const number = (amount: number) => amount.toLocaleString('en-US');
  return (
    <PanelFrame integration={integration}>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          role="switch"
          checked={value.asDocument ?? false}
          onChange={(event) => onChange({ ...value, asDocument: event.target.checked })}
          className="mt-1"
          disabled={disabled}
        />
        <span>
          <span className="font-medium">Post as swipeable document</span>
          <span className="text-muted-foreground block text-xs">
            Each image becomes one page, in this order. A post here takes up to{' '}
            {Math.min(POST_MAX_MEDIA, LINKEDIN_MAX_IMAGES)} images. LinkedIn&apos;s own limits are{' '}
            {number(LINKEDIN_MAX_TEXT_LENGTH)} characters, {LINKEDIN_MAX_IMAGES} images and{' '}
            {LINKEDIN_DOCUMENT_MAX_PAGES} pages.
          </span>
        </span>
      </label>
      {value.asDocument ? (
        <>
          {canSwipe ? null : (
            <p className="text-danger text-xs" role="alert">
              A document needs at least {LINKEDIN_DOCUMENT_MIN_IMAGES} images and no video. Add
              images or switch it off.
            </p>
          )}
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Document title</span>
            <Input
              value={value.documentTitle ?? ''}
              onChange={(event) => onChange({ ...value, documentTitle: event.target.value })}
              maxLength={LINKEDIN_DOCUMENT_TITLE_MAX_LENGTH}
              placeholder="Without a title, the first line of the post is used"
              disabled={disabled}
            />
          </label>
        </>
      ) : null}
    </PanelFrame>
  );
}
