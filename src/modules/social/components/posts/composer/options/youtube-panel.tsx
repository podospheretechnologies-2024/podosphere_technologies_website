'use client';

import { ImagePlus } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input, inputClass } from '@/shared/components/ui/input';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import {
  YOUTUBE_PRIVACY,
  YOUTUBE_PRIVACY_LABELS,
  YOUTUBE_TAGS_MAX_LENGTH,
  YOUTUBE_TITLE_MAX_LENGTH,
  youtubeTagsLength,
  type YouTubePrivacy,
} from '../../../../config/channel-options';
import { POST_MAX_MEDIA } from '../../../../config/posts';
import { countVideos } from '../../../../config/publish-rules/types';
import type { PostMedia } from '../../../../types/post';
import { TagInput } from '../../../inbox/tag-input';
import { MediaPicker } from '../media-picker';
import { PanelFrame } from './panel-frame';
import type { ChannelOptionsPanelProps } from './panel-props';

/** YouTube ignores a tag that is longer. */
const TAG_MAX_LENGTH = 100;
const TAGS_MAX = 50;
const SHORT_MAX_SECONDS = 180;

const MADE_FOR_KIDS = [
  { value: 'channel', label: 'As set on the channel' },
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
] as const;
const YES_NO = [
  { value: 'no', label: 'No' },
  { value: 'yes', label: 'Yes' },
] as const;

/** YouTube makes a Short of a square or upright video of up to 3 minutes. */
export function isYouTubeShort(width: number, height: number, seconds: number): boolean {
  return width > 0 && height >= width && seconds <= SHORT_MAX_SECONDS;
}

/** Why a file of the media library cannot be the thumbnail. The server checks it again. */
export function thumbnailPickProblem({ type, url }: Pick<PostMedia, 'type' | 'url'>) {
  return type === 'image' && /\.(jpe?g|png)$/i.test(url)
    ? null
    : 'Pick a JPG or PNG picture for the thumbnail';
}

/** Extra fields of a YouTube video. */
export function YouTubePanel({
  value,
  onChange,
  integration,
  media,
  disabled,
}: ChannelOptionsPanelProps<'youtube'>) {
  const title = value.title ?? '';
  const tags = value.tags ?? [];
  const [tagsError, setTagsError] = useState<string | null>(null);
  const video = media.find((item) => item.type === 'video');

  function changeTags(typed: string[]) {
    const next = [...new Set(typed.map((tag) => tag.replace(/[<>]/g, '').trim()))].filter(Boolean);
    const tooLong = next.length > tags.length && youtubeTagsLength(next) > YOUTUBE_TAGS_MAX_LENGTH;
    setTagsError(
      tooLong ? `Tags can be at most ${YOUTUBE_TAGS_MAX_LENGTH} characters together` : null
    );
    if (!tooLong) onChange({ ...value, tags: next.length > 0 ? next : undefined });
  }

  return (
    <PanelFrame integration={integration}>
      <label className="block space-y-1.5">
        <span className="flex items-baseline justify-between gap-2">
          <span className="text-sm font-medium">Video title</span>
          <span className="text-muted-foreground text-xs tabular-nums">
            {title.length} / {YOUTUBE_TITLE_MAX_LENGTH}
          </span>
        </span>
        <Input
          value={title}
          onChange={(event) => onChange({ ...value, title: event.target.value })}
          maxLength={YOUTUBE_TITLE_MAX_LENGTH}
          placeholder="Without a title, the start of the post text is used"
          disabled={disabled}
        />
        {/[<>]/.test(title) && (
          <span className="text-danger block text-xs">
            The title cannot have &lt; or &gt; in it
          </span>
        )}
      </label>
      <p className="text-muted-foreground text-xs">
        The whole post text becomes the description.
        {video && media.some((item) => item.type === 'image')
          ? ' Pictures in this post are not sent to YouTube.'
          : ''}
        {countVideos(media) > 1 ? ' Only the first video goes out on YouTube.' : ''}
      </p>
      {video && <ShortHint key={video.url} url={video.url} />}

      <label className="block space-y-1.5">
        <span className="text-sm font-medium">Who can watch it</span>
        <select
          value={value.privacy ?? 'public'}
          onChange={(event) =>
            onChange({ ...value, privacy: event.target.value as YouTubePrivacy })
          }
          disabled={disabled}
          className={inputClass}
        >
          {YOUTUBE_PRIVACY.map((privacy) => (
            <option key={privacy} value={privacy}>
              {YOUTUBE_PRIVACY_LABELS[privacy]}
            </option>
          ))}
        </select>
      </label>

      <TagInput
        label="Tags"
        hint={`${youtubeTagsLength(tags)} of ${YOUTUBE_TAGS_MAX_LENGTH} characters used`}
        values={tags}
        onChange={changeTags}
        max={TAGS_MAX}
        maxLength={TAG_MAX_LENGTH}
        placeholder="Type a tag and press Enter"
        addOnBlur
        disabled={disabled}
      />
      {tagsError && (
        <p role="alert" className="text-danger text-xs">
          {tagsError}
        </p>
      )}

      <Field label="Made for kids">
        <SegmentedControl
          label="Made for kids"
          options={MADE_FOR_KIDS}
          value={value.madeForKids === undefined ? 'channel' : value.madeForKids ? 'yes' : 'no'}
          onChange={(next) =>
            onChange({ ...value, madeForKids: next === 'channel' ? undefined : next === 'yes' })
          }
          disabled={disabled}
        />
      </Field>
      <Field
        label="Made or changed with AI"
        hint="Say yes when people, places or events look real but are not. YouTube then shows a label."
      >
        <SegmentedControl
          label="Made or changed with AI"
          options={YES_NO}
          value={value.synthetic ? 'yes' : 'no'}
          onChange={(next) => onChange({ ...value, synthetic: next === 'yes' })}
          disabled={disabled}
        />
      </Field>

      <ThumbnailField
        mediaId={value.thumbnailMediaId}
        onChange={(thumbnailMediaId) => onChange({ ...value, thumbnailMediaId })}
        disabled={disabled}
      />
    </PanelFrame>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">{label}</p>
      {children}
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </div>
  );
}

/** The library does not know the size of a video, so the browser reads it from the file. */
function ShortHint({ url }: { url: string }) {
  const [isShort, setIsShort] = useState(false);
  return (
    <>
      <video
        src={url}
        preload="metadata"
        muted
        hidden
        onLoadedMetadata={({ currentTarget: { videoWidth, videoHeight, duration } }) =>
          setIsShort(isYouTubeShort(videoWidth, videoHeight, duration))
        }
      />
      {isShort && (
        <p className="text-muted-foreground text-xs">
          <span className="text-foreground font-medium">Short:</span> this video is upright or
          square and up to 3 minutes long, so YouTube shows it as a Short.
        </p>
      )}
    </>
  );
}

function ThumbnailField({
  mediaId,
  onChange,
  disabled,
}: {
  mediaId: string | undefined;
  onChange: (mediaId: string | undefined) => void;
  disabled: boolean;
}) {
  const hintId = useId();
  const [open, setOpen] = useState(false);
  // Only known for a picture that was picked just now; a saved post has the id alone.
  const [picked, setPicked] = useState<PostMedia | null>(null);
  const [error, setError] = useState<string | null>(null);
  const preview = picked && picked.id === mediaId ? picked.url : null;

  function pick([file]: PostMedia[]) {
    if (!file) return;
    const problem = thumbnailPickProblem(file);
    setError(problem);
    if (problem) return;
    setPicked(file);
    onChange(file.id);
  }

  return (
    <Field label="Thumbnail">
      <div className="flex flex-wrap items-center gap-2">
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt="" className="h-14 w-24 rounded-md object-cover" />
        ) : (
          mediaId && <span className="text-muted-foreground text-sm">Own picture chosen</span>
        )}
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setOpen(true)}
          disabled={disabled}
          aria-describedby={hintId}
        >
          <ImagePlus className="size-3.5" aria-hidden />
          {mediaId ? 'Change picture' : 'Choose picture'}
        </Button>
        {mediaId && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setError(null);
              onChange(undefined);
            }}
            disabled={disabled}
          >
            Remove
          </Button>
        )}
      </div>
      <p id={hintId} className="text-muted-foreground text-xs">
        JPG or PNG. YouTube only takes one from a verified channel.
      </p>
      {error && (
        <p role="alert" className="text-danger text-xs">
          {error}
        </p>
      )}
      <MediaPicker
        open={open}
        alreadySelected={POST_MAX_MEDIA - 1}
        onClose={() => setOpen(false)}
        onInsert={pick}
      />
    </Field>
  );
}
