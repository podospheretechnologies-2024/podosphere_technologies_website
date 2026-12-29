'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import useSWRImmutable from 'swr/immutable';
import { Button } from '@/shared/components/ui/button';
import { Card } from '@/shared/components/ui/card';
import { inputClass } from '@/shared/components/ui/input';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { cn } from '@/shared/lib/cn';
import {
  AI_PHOTO_PRESENTERS,
  AI_PRESENTERS,
  findPhotoPresenter,
  findPresenter,
} from '../../config/ai-presenters';
import { aiMediaUrl, saveAiVideo } from '../../lib/ai-media.client';
import { spokenRange } from '../../lib/ai-video/analyze-voice';
import { buildCaptions } from '../../lib/ai-video/captions';
import { CLOSING_SECONDS, DEVANAGARI_FONTS, type VideoShape } from '../../lib/ai-video/draw-frame';
import {
  planSeconds,
  renderVideo,
  type BackdropFile,
  type VideoPlan,
} from '../../lib/ai-video/render-video';
import { makeTalkingPhoto } from '../../lib/ai-video/talking-photo';
import { revalidateMediaLibrary } from '../../lib/media.client';
import { revalidatePosts } from '../../lib/posts.client';
import type { AiMediaJobItem, AiMediaOverview } from '../../types/ai-media';
import type { MediaItem } from '../../types/media';
import type { PostMedia } from '../../types/post';
import { MediaPicker } from '../posts/composer/media-picker';
import { PostComposer } from '../posts/composer/post-composer';
import { SHAPE_OPTIONS } from './clip-form';
import { VideoPreview } from './video-preview';

const DARK = '#080810';
const LIGHT = '#F7F6F3';
const NO_PRESENTER = 'none';
const HEADLINE_MAX_LENGTH = 90;
const CLOSING_MAX_LENGTH = 40;
/** Share of the bar for the speaking presenter; putting the video together takes seconds. */
const PRESENTER_SHARE = 0.94;
const PHOTO_OPTIONS = AI_PHOTO_PRESENTERS.map(({ id, name }) => ({
  value: id as string,
  label: name as string,
}));
const DRAWN_OPTIONS = [
  ...AI_PRESENTERS.map(({ id, name }) => ({ value: id as string, label: `${name} (drawn)` })),
  { value: NO_PRESENTER, label: 'No presenter' },
];

async function loadBlob(url: string): Promise<Blob> {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Could not load this file');
  return response.blob();
}

async function loadVoice(url: string): Promise<AudioBuffer> {
  const bytes = await (await loadBlob(url)).arrayBuffer();
  return new OfflineAudioContext(1, 1, 48_000).decodeAudioData(bytes);
}

async function loadPicture(url: string): Promise<{ blob: Blob; bitmap: ImageBitmap }> {
  const blob = await loadBlob(url);
  return { blob, bitmap: await createImageBitmap(blob) };
}

/** The presenter speaking is minutes of work, so a new headline or colour uses it again. */
type Speaking = { photo: Blob; voice: AudioBuffer; clip: Blob };
type Progress = { share: number; text: string };
type Finished = { blob: Blob; url: string; plan: VideoPlan; jobIds: string[] };

export function VideoBuilder({
  clientId,
  photoPresenters,
  brand,
  voiceJob,
  clipJob,
  onClearVoice,
  onClearClip,
}: {
  clientId: string;
  /** Off for a client without a monthly limit. */
  photoPresenters: boolean;
  brand: AiMediaOverview['brand'];
  voiceJob: AiMediaJobItem | null;
  clipJob: AiMediaJobItem | null;
  onClearVoice: () => void;
  onClearClip: () => void;
}) {
  const [shape, setShape] = useState<VideoShape>('portrait');
  const [presenterId, setPresenterId] = useState<string>(
    (photoPresenters ? AI_PHOTO_PRESENTERS : AI_PRESENTERS)[0].id
  );
  const [headline, setHeadline] = useState('');
  const [closing, setClosing] = useState('');
  const [showCaptions, setShowCaptions] = useState(true);
  const [picture, setPicture] = useState<PostMedia | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [finished, setFinished] = useState<Finished | null>(null);
  const [saved, setSaved] = useState<MediaItem | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const work = useRef<AbortController | null>(null);
  const speaking = useRef<Speaking | null>(null);

  const voiceUrl = voiceJob ? aiMediaUrl(clientId, `/${voiceJob.id}/file`) : null;
  const clipUrl = clipJob ? aiMediaUrl(clientId, `/${clipJob.id}/file`) : null;
  const voice = useSWRImmutable(voiceUrl ? ['ai-voice', voiceUrl] : null, ([, url]) =>
    loadVoice(url)
  );
  const clip = useSWRImmutable(clipUrl ? ['ai-clip', clipUrl] : null, ([, url]) => loadBlob(url));
  const image = useSWRImmutable(picture ? ['ai-picture', picture.url] : null, ([, url]) =>
    loadPicture(url)
  );
  // The AI clip fills the frame itself, so only a drawn presenter fits in front of it.
  const shownPresenterId =
    clipJob && findPhotoPresenter(presenterId) ? AI_PRESENTERS[0].id : presenterId;
  const photoPresenter = findPhotoPresenter(shownPresenterId);
  const photo = useSWRImmutable(
    photoPresenter ? ['ai-presenter', photoPresenter.photo] : null,
    ([, url]) => loadPicture(url)
  );

  // Leaving the page stops a video that is still being put together.
  useEffect(() => () => work.current?.abort(), []);
  const finishedUrl = finished?.url;
  useEffect(
    () => () => {
      if (finishedUrl) URL.revokeObjectURL(finishedUrl);
    },
    [finishedUrl]
  );

  // Plain values, not the job and brand objects: those are new after every refresh of the list, and
  // the video on screen would look out of date.
  const { name: brandName, primary, onPrimary } = brand;
  const script = voiceJob?.prompt ?? null;
  const hasClip = clipJob !== null;
  const clipSeconds = clipJob?.seconds ?? 0;
  const plan = useMemo<VideoPlan>(() => {
    const sound = voice.data ?? null;
    const backdrop: BackdropFile | null = clip.data
      ? { kind: 'clip', blob: clip.data }
      : image.data
        ? { kind: 'image', blob: image.data.blob }
        : null;
    return {
      look: {
        shape,
        primary,
        onPrimary,
        dark: DARK,
        light: LIGHT,
        brandName,
        headline: headline.trim(),
        closing: closing.trim(),
        // Without a voice a presenter would stand there with a shut mouth.
        presenter: sound || !hasClip ? (findPresenter(shownPresenterId) ?? null) : null,
        font: `${typeof document === 'undefined' ? '' : `${getComputedStyle(document.body).fontFamily}, `}${DEVANAGARI_FONTS}`,
      },
      voice: sound,
      captions:
        sound && script && showCaptions
          ? buildCaptions(script, spokenRange(sound.getChannelData(0), sound.sampleRate))
          : [],
      backdrop,
      person: photo.data ? { photo: photo.data.blob, clip: null } : null,
      clipSeconds,
    };
  }, [
    voice.data,
    clip.data,
    image.data,
    photo.data,
    shape,
    primary,
    onPrimary,
    brandName,
    headline,
    closing,
    shownPresenterId,
    showCaptions,
    script,
    hasClip,
    clipSeconds,
  ]);

  const loading =
    (voiceJob !== null && !voice.data) ||
    (clipJob !== null && !clip.data) ||
    (picture !== null && !clipJob && !image.data) ||
    (photoPresenter !== undefined && !photo.data);
  const loadError = voice.error ?? clip.error ?? image.error ?? photo.error;
  const jobIds = [voiceJob?.id, clipJob?.id].filter((id): id is string => Boolean(id));
  // Any change after the video was made: the file on screen is no longer what the preview shows.
  const outdated = finished !== null && finished.plan !== plan;

  async function make() {
    const controller = new AbortController();
    work.current = controller;
    const show = (next: Progress) => {
      if (!controller.signal.aborted) setProgress(next);
    };
    show({ share: 0, text: 'Starting' });
    setError(null);
    setFinished(null);
    setSaved(null);
    try {
      const { person, voice: sound } = plan;
      // Always long enough for a last line, so adding one later does not take minutes again.
      const seconds = planSeconds(plan) + (plan.look.closing ? 0 : CLOSING_SECONDS);
      const before = person && sound ? PRESENTER_SHARE : 0;
      let ready = plan;
      if (person && sound) {
        const last = speaking.current;
        const same = last?.photo === person.photo && last.voice === sound;
        const clip = same
          ? last.clip
          : await makeTalkingPhoto(
              { photo: person.photo, voice: sound, seconds },
              ({ share, text }) => show({ share: share * before, text }),
              controller.signal
            );
        speaking.current = { photo: person.photo, voice: sound, clip };
        ready = { ...plan, person: { ...person, clip } };
      }
      const blob = await renderVideo(
        ready,
        (share) =>
          show({ share: before + share * (1 - before), text: 'Putting the video together' }),
        controller.signal
      );
      setFinished({ blob, url: URL.createObjectURL(blob), plan, jobIds });
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : 'The video could not be made');
      }
    } finally {
      if (!controller.signal.aborted) setProgress(null);
    }
  }

  function stop() {
    work.current?.abort();
    setProgress(null);
  }

  async function save() {
    if (!finished) return;
    setSaving(true);
    setError(null);
    try {
      const name = finished.plan.look.headline.replaceAll('*', '') || brand.name;
      setSaved(
        await saveAiVideo(clientId, {
          video: finished.blob,
          // By letters, not code units: half an emoji cannot be sent.
          fileName: `ai-video ${Array.from(name).slice(0, 60).join('')}.mp4`,
          jobIds: finished.jobIds,
        })
      );
      void revalidateMediaLibrary();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The video could not be saved');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="space-y-4 self-start">
      <div>
        <h2 className="text-sm font-semibold">2. Put the video together</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          This happens on your computer and costs nothing. Every video says “AI-generated video”.
        </p>
      </div>

      <VideoPreview
        plan={plan}
        picture={image.data?.bitmap ?? null}
        clipUrl={clipUrl}
        photo={photo.data?.bitmap ?? null}
      />
      {photoPresenter && (
        <p className="text-muted-foreground text-xs">
          {photoPresenter.name} is not a real person. The lips move in the finished video, not in
          this preview. Making it takes about 10 to 15 seconds of work for each second of voice, on
          a computer with a graphics card.
        </p>
      )}

      <div className="flex flex-wrap gap-2 text-xs">
        <span className="bg-surface-muted rounded-md px-2 py-1">
          Voice: {voiceJob ? 'chosen' : 'none yet'}
          {voiceJob && (
            <button type="button" onClick={onClearVoice} className="text-primary ml-2 underline">
              Remove
            </button>
          )}
        </span>
        <span className="bg-surface-muted rounded-md px-2 py-1">
          Clip: {clipJob ? 'chosen' : 'none'}
          {clipJob && (
            <button type="button" onClick={onClearClip} className="text-primary ml-2 underline">
              Remove
            </button>
          )}
        </span>
      </div>

      <label className="block text-xs font-medium">
        Headline (put *stars* around the words to colour)
        <input
          value={headline}
          onChange={(event) => setHeadline(event.target.value)}
          maxLength={HEADLINE_MAX_LENGTH}
          placeholder="2026: ads. 2027: *poora system*"
          className={cn(inputClass, 'mt-1')}
        />
      </label>
      <label className="block text-xs font-medium">
        Last line (stays 2 seconds at the end, leave empty for none)
        <input
          value={closing}
          onChange={(event) => setClosing(event.target.value)}
          maxLength={CLOSING_MAX_LENGTH}
          placeholder="DM kijiye: SYSTEM"
          className={cn(inputClass, 'mt-1')}
        />
      </label>
      <div>
        <p className="mb-1 text-xs font-medium">Presenter</p>
        <SegmentedControl
          label="Presenter"
          options={
            clipJob || !photoPresenters ? DRAWN_OPTIONS : [...PHOTO_OPTIONS, ...DRAWN_OPTIONS]
          }
          value={shownPresenterId}
          onChange={setPresenterId}
        />
      </div>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div>
          <p className="mb-1 text-xs font-medium">Shape</p>
          <SegmentedControl
            label="Shape of the video"
            options={SHAPE_OPTIONS}
            value={shape}
            onChange={setShape}
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={showCaptions}
            onChange={(event) => setShowCaptions(event.target.checked)}
          />
          Show captions
        </label>
      </div>
      {!clipJob && (
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => setPickerOpen(true)}>
            {photoPresenter
              ? picture
                ? 'Change the picture in the middle'
                : 'Picture to show in the middle'
              : picture
                ? 'Change background picture'
                : 'Background picture'}
          </Button>
          {picture && (
            <Button variant="ghost" size="sm" onClick={() => setPicture(null)}>
              {photoPresenter ? 'No picture' : 'Use brand colours'}
            </Button>
          )}
        </div>
      )}

      {(error || loadError) && (
        <p role="alert" className="text-danger text-sm">
          {error ?? 'A voice, clip or picture could not be loaded. Reload the page.'}
        </p>
      )}

      {progress === null ? (
        <Button
          onClick={() => void make()}
          disabled={loading || saving || jobIds.length === 0}
          variant={finished && !outdated ? 'secondary' : 'primary'}
        >
          {jobIds.length === 0
            ? 'Choose a voice or a clip first'
            : loading
              ? 'Loading…'
              : finished
                ? 'Make it again'
                : 'Make the video'}
        </Button>
      ) : (
        <div className="space-y-2">
          <div
            role="progressbar"
            aria-label="Making the video"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress.share * 100)}
            className="bg-surface-muted h-2 overflow-hidden rounded-full"
          >
            <div className="bg-primary h-full" style={{ width: `${progress.share * 100}%` }} />
          </div>
          <div className="flex items-center justify-between">
            <p className="text-muted-foreground text-xs">
              {progress.text}. Keep this tab open and in front.
            </p>
            <Button variant="ghost" size="sm" onClick={stop}>
              Stop
            </Button>
          </div>
        </div>
      )}

      {finished && (
        <div className="border-border space-y-3 rounded-lg border p-3">
          {outdated && (
            <p className="text-warning text-xs">
              You changed something after this was made. Make it again to have the change in it.
            </p>
          )}
          <video
            controls
            playsInline
            src={finished.url}
            className="mx-auto max-h-96 rounded-lg bg-black"
          />
          {saved ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-success text-sm">Saved in this client’s media library.</p>
              <Button size="sm" onClick={() => setComposerOpen(true)}>
                Make a post with it
              </Button>
            </div>
          ) : (
            <Button onClick={() => void save()} disabled={saving}>
              {saving ? 'Saving…' : 'Save to media library'}
            </Button>
          )}
        </div>
      )}

      <MediaPicker
        open={pickerOpen}
        alreadySelected={[]}
        onePictureFor="the background"
        onClose={() => setPickerOpen(false)}
        onInsert={(media) => {
          const found = media.find((entry) => entry.type === 'image');
          setError(found ? null : 'Choose a picture for the background, not a video.');
          if (found) setPicture(found);
        }}
      />
      {saved && (
        <PostComposer
          open={composerOpen}
          group={null}
          initialItems={
            composerOpen
              ? [
                  {
                    content: '',
                    media: [
                      { id: saved.id, url: saved.url, type: saved.type, format: 'reel', alt: null },
                    ],
                  },
                ]
              : undefined
          }
          onClose={() => setComposerOpen(false)}
          onSaved={() => {
            setComposerOpen(false);
            void revalidatePosts();
          }}
        />
      )}
    </Card>
  );
}
