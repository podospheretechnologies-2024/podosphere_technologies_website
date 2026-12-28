'use client';

import { Captions, FileText, Music, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import useSWRImmutable from 'swr/immutable';
import { Button } from '@/shared/components/ui/button';
import { Input, inputClass } from '@/shared/components/ui/input';
import { Modal } from '@/shared/components/ui/modal';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { cn } from '@/shared/lib/cn';
import { fetcher } from '@/shared/lib/fetcher';
import type { BrandKit } from '../../config/brand-kit';
import { DEFAULT_MEDIA_FORMAT } from '../../config/media';
import { findSubtitleStyle, SUBTITLE_ACCENTS } from '../../config/subtitle-styles';
import { spokenRange } from '../../lib/ai-video/analyze-voice';
import { useClientScopeKey } from '../../hooks/use-client-scope';
import { revalidateMediaLibrary, uploadMediaFile } from '../../lib/media.client';
import { toPostMedia } from '../../lib/post-media';
import { isHexColour, type SubtitleLook } from '../../lib/video-editor/draw-subtitles';
import { toHinglish } from '../../lib/video-editor/hinglish';
import { decodeSound, decodeVideoSound, isSilent } from '../../lib/video-editor/mix-sound';
import { MAX_EDIT_SECONDS, renderEdit } from '../../lib/video-editor/render-edit';
import {
  findSavedEdit,
  newDraft,
  rememberEdit,
  type EditDraft,
} from '../../lib/video-editor/saved-edits';
import {
  canListenAccurately,
  listenToSpeech,
  type SpeechStep,
} from '../../lib/video-editor/speech.client';
import {
  SPEECH_MODELS,
  type SpeechQuality,
  type SpokenLanguage,
} from '../../lib/video-editor/speech-models';
import {
  cueAt,
  cuesFromText,
  cueText,
  fitToSeconds,
  groupWords,
  plainScript,
  regroup,
  type SubtitleCue,
} from '../../lib/video-editor/subtitles';
import type { PostMedia } from '../../types/post';
import { CueList } from './cue-list';
import { StyleGrid } from './style-grid';
import { loadSubtitleFonts, SUBTITLE_FONTS } from './subtitle-fonts';
import { VideoStage } from './video-stage';

const CLOSE_QUESTION = 'Close without saving? The new sound and subtitles are lost.';
const SCRIPT_MAX_LENGTH = 5000;
/** Quiet enough to hear a voice over it. */
const MUSIC_UNDER_VOICE = 25;
const MUSIC_ALONE = 80;

type Letters = 'english' | 'hindi';
type Tab = 'subtitles' | 'sound';
/** `share` runs from 0 to 1. */
type Status = { text: string; share?: number };

const TABS = [
  { value: 'subtitles', label: 'Subtitles' },
  { value: 'sound', label: 'Music' },
] as const;
const SPOKEN = [
  { value: 'hindi', label: 'Hindi / Hinglish' },
  { value: 'english', label: 'English' },
] as const;
const LETTERS = [
  { value: 'english', label: 'Aise likho' },
  { value: 'hindi', label: 'ऐसे लिखो' },
] as const;

interface VideoEditorDialogProps {
  open: boolean;
  /** The video in the post. */
  media: PostMedia;
  /** Text of the post, one of the places subtitles can come from. */
  caption: string;
  onClose: () => void;
  /** The new video, which takes the place of the old one in the post. */
  onSaved: (media: PostMedia) => void;
}

/** Music and subtitles that go into the video itself, so every channel shows them. */
export function VideoEditorDialog({
  open,
  media,
  caption,
  onClose,
  onSaved,
}: VideoEditorDialogProps) {
  const changed = useRef(false);

  return (
    <Modal
      open={open}
      size="xl"
      title="Music & subtitles"
      description="They go into the video itself, so Instagram and Facebook both show them. Everything happens on this computer and is free."
      mayClose={() => !changed.current || window.confirm(CLOSE_QUESTION)}
      onClose={() => {
        changed.current = false;
        onClose();
      }}
    >
      {open && (
        <EditorLoader
          key={media.id}
          media={media}
          caption={caption}
          onChanged={(value) => {
            changed.current = value;
          }}
          onSaved={(saved) => {
            changed.current = false;
            onSaved(saved);
            onClose();
          }}
        />
      )}
    </Modal>
  );
}

interface LoadedVideo {
  file: Blob;
  url: string;
  size: { width: number; height: number };
  seconds: number;
  /** Null when there is nothing to hear. */
  sound: AudioBuffer | null;
}

function readVideo(url: string): Promise<Pick<LoadedVideo, 'size' | 'seconds'>> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () =>
      resolve({
        size: { width: video.videoWidth, height: video.videoHeight },
        seconds: video.duration,
      });
    video.onerror = () => reject(new Error('This browser cannot play the video'));
    video.src = url;
  });
}

async function loadVideo(source: string, signal: AbortSignal): Promise<LoadedVideo> {
  const response = await fetch(source, { signal });
  if (!response.ok) throw new Error('The video could not be loaded');
  const file = await response.blob();
  const url = URL.createObjectURL(file);
  try {
    const details = await readVideo(url);
    if (details.seconds > MAX_EDIT_SECONDS) {
      throw new Error(
        `Music and subtitles work for videos of up to ${MAX_EDIT_SECONDS / 60} minutes.`
      );
    }
    const sound = await decodeVideoSound(file);
    signal.throwIfAborted();
    return { file, url, ...details, sound: isSilent(sound) ? null : sound };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

function EditorLoader({
  media,
  ...props
}: Pick<VideoEditorDialogProps, 'media' | 'caption' | 'onSaved'> & {
  onChanged: (changed: boolean) => void;
}) {
  const [saved] = useState(() => findSavedEdit(media.id));
  const [video, setVideo] = useState<LoadedVideo | null>(null);
  /** The video before the last edit; when that is gone, the one in the post. */
  const [fromSaved, setFromSaved] = useState(saved !== null);
  const [error, setError] = useState<string | null>(null);
  const scopeKey = useClientScopeKey();
  const kit = useSWRImmutable<Partial<BrandKit>>(
    ['/api/social/ai/brand-kit', scopeKey],
    ([url]: [string, string]) => fetcher(url),
    { shouldRetryOnError: false }
  );

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let url: string | null = null;
    async function load() {
      const original = saved
        ? await loadVideo(saved.source.url, signal).catch(() => {
            signal.throwIfAborted();
            setFromSaved(false);
            return null;
          })
        : null;
      const loaded = original ?? (await loadVideo(media.url, signal));
      url = loaded.url;
      setVideo(loaded);
    }
    load().catch((cause: unknown) => {
      if (signal.aborted) return;
      setError(cause instanceof Error ? cause.message : 'The video could not be loaded');
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [media.url, saved]);

  if (error) return <Notice kind="error">{error}</Notice>;
  if (!video || kit.isLoading) {
    return <p className="text-muted-foreground text-sm">Loading the video…</p>;
  }
  const brand = [kit.data?.accent_colour, kit.data?.primary_colour]
    .map((colour) => colour?.trim() ?? '')
    .find(isHexColour);
  return (
    <Editor
      {...props}
      media={media}
      source={fromSaved && saved ? saved.source : { id: media.id, url: media.url }}
      video={video}
      brand={brand ?? null}
      initial={fromSaved && saved ? saved.draft : null}
    />
  );
}

/** Music files that were chosen since the page was opened, for the next edit of the same video. */
const chosenMusic = new Map<string, { name: string; sound: AudioBuffer }>();

function Editor({
  media,
  source,
  caption,
  video,
  brand,
  initial,
  onChanged,
  onSaved,
}: {
  media: PostMedia;
  source: Pick<PostMedia, 'id' | 'url'>;
  caption: string;
  video: LoadedVideo;
  brand: string | null;
  initial: EditDraft | null;
  onChanged: (changed: boolean) => void;
  onSaved: (media: PostMedia) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const work = useRef<AbortController | null>(null);
  const [draft, setDraft] = useState<EditDraft>(() => initial ?? newDraft(brand));
  const [music, setMusic] = useState<AudioBuffer | null>(() => {
    const kept = chosenMusic.get(source.id);
    return kept && kept.name === initial?.musicName ? kept.sound : null;
  });
  const [tab, setTab] = useState<Tab>('subtitles');
  const [time, setTime] = useState(0);
  const [status, setStatus] = useState<Status | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = status !== null;

  // The post can change while the video is made; the new video goes into the post as it is then.
  const latestSaved = useRef(onSaved);
  useEffect(() => {
    latestSaved.current = onSaved;
  });
  useEffect(() => () => work.current?.abort(), []);

  const style = findSubtitleStyle(draft.styleId);
  const look = useMemo<SubtitleLook>(
    () => ({
      style,
      accent: draft.accent,
      position: draft.position,
      size: draft.size,
      fonts: SUBTITLE_FONTS,
    }),
    [style, draft.accent, draft.position, draft.size]
  );
  const activeCue = cueAt(draft.cues, time);
  const changesSomething =
    draft.cues.length > 0 || music !== null || (video.sound !== null && draft.originalVolume < 100);

  /** Only the name of a music file is remembered between visits, not the file. */
  const musicMissing = music === null && draft.musicName !== null;

  function change(next: Partial<EditDraft>) {
    onChanged(true);
    setDraft((current) => ({ ...current, ...next }));
  }

  function seek(to: number) {
    if (videoRef.current) videoRef.current.currentTime = to;
    setTime(to);
  }

  /** New subtitles are shown at once, not only when somebody presses play. */
  function show(cues: SubtitleCue[]) {
    change({ cues });
    if (cues[0]) seek((cues[0].start + cues[0].end) / 2);
  }

  function fillFromText(text: string, from: 'caption' | 'script'): boolean {
    const script = plainScript(text);
    if (!script) return false;
    const fitted = from === 'caption' ? fitToSeconds(script, video.seconds) : script;
    const range = video.sound
      ? spokenRange(video.sound.getChannelData(0), video.sound.sampleRate)
      : { start: 0.2, end: Math.max(1, video.seconds - 0.3) };
    show(cuesFromText(fitted, range, style.words));
    return true;
  }

  /** One task at a time, which the person can stop. */
  async function run(first: string, task: (signal: AbortSignal) => Promise<void>) {
    const controller = new AbortController();
    work.current = controller;
    videoRef.current?.pause();
    setError(null);
    setNote(null);
    setStatus({ text: first });
    try {
      await task(controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : 'That did not work');
      }
    } finally {
      if (work.current === controller) {
        work.current = null;
        setStatus(null);
      }
    }
  }

  function stop() {
    work.current?.abort();
    work.current = null;
    setStatus(null);
  }

  async function finish() {
    await run('Making the video…', async (signal) => {
      await loadSubtitleFonts(look, draft.cues.map(cueText).join(' '));
      const file = await renderEdit(
        {
          video: video.file,
          cues: draft.cues,
          look,
          sound: {
            original: video.sound,
            originalVolume: draft.originalVolume / 100,
            music,
            musicVolume: draft.musicVolume / 100,
            musicStart: draft.musicStart,
          },
        },
        (share) => {
          if (!signal.aborted) setStatus({ text: 'Making the video…', share });
        },
        signal
      );
      setStatus({ text: 'Saving…' });
      const parts = [music && 'music', draft.cues.length > 0 && 'subtitles'].filter(Boolean);
      const name = `Video with ${parts.join(' and ') || 'new sound'}.mp4`;
      const item = await uploadMediaFile(
        new File([file], name, { type: 'video/mp4' }),
        media.format,
        null,
        source.id
      );
      // Stopped while it was being saved: the file stays in the library, the post keeps its video.
      if (signal.aborted) return;
      rememberEdit(item.id, { source, draft });
      if (music && draft.musicName) {
        chosenMusic.set(source.id, { name: draft.musicName, sound: music });
      }
      void revalidateMediaLibrary();
      latestSaved.current(toPostMedia(item, media.format ?? DEFAULT_MEDIA_FORMAT));
    });
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
      <div className="space-y-3 lg:sticky lg:top-6 lg:self-start">
        <VideoStage
          url={video.url}
          size={video.size}
          seconds={video.seconds}
          videoRef={videoRef}
          cues={draft.cues}
          look={look}
          originalVolume={draft.originalVolume / 100}
          music={music}
          musicVolume={draft.musicVolume / 100}
          musicStart={draft.musicStart}
          onTime={setTime}
        />
        {musicMissing && (
          <Notice kind="error">
            This video had the music “{draft.musicName}”. Choose that file again, or go on without
            it.
            <span className="mt-2 flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => setTab('sound')} disabled={busy}>
                Choose the file
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => change({ musicName: null })}
                disabled={busy}
              >
                Without music
              </Button>
            </span>
          </Notice>
        )}
        {note && <Notice>{note}</Notice>}
        {error && <Notice kind="error">{error}</Notice>}

        <div className="flex flex-wrap items-center gap-3">
          {status ? (
            <>
              {/* Read aloud once for each step, not for every percent. */}
              <p role="status" className="text-sm">
                {status.text}
              </p>
              {status.share !== undefined && (
                <span className="text-sm tabular-nums" aria-hidden>
                  {Math.round(status.share * 100)}%
                </span>
              )}
              <Button variant="secondary" size="sm" onClick={stop} autoFocus>
                Stop
              </Button>
            </>
          ) : (
            <Button onClick={() => void finish()} disabled={!changesSomething || musicMissing}>
              Put it on the video
            </Button>
          )}
          <p className="text-muted-foreground text-xs">
            The original stays in the media library. If your client approves posts, the new video
            goes to them again.
          </p>
        </div>
      </div>

      <div className="space-y-4">
        {initial && (
          <Notice>
            You are changing the video as it was before, so the old subtitles are not under the new
            ones.
          </Notice>
        )}
        <SegmentedControl label="What to add" options={TABS} value={tab} onChange={setTab} />

        {tab === 'subtitles' ? (
          <SubtitlesTab
            draft={draft}
            brand={brand}
            hasSound={video.sound !== null}
            caption={caption}
            activeCue={activeCue}
            time={time}
            seconds={video.seconds}
            busy={busy}
            onChange={change}
            onSeek={seek}
            onStyle={(next) => {
              const cues =
                next.words === style.words ? draft.cues : regroup(draft.cues, next.words);
              change({ styleId: next.id, cues });
              if (cues[0] && !cueAt(cues, time)) seek((cues[0].start + cues[0].end) / 2);
            }}
            onFillFromText={fillFromText}
            onListen={(options) =>
              run('Getting ready…', async (signal) => {
                const sound = video.sound;
                if (!sound) {
                  if (!fillFromText(caption, 'caption')) {
                    throw new Error(
                      'This video has no sound and the post has no text yet. Write or paste the words below.'
                    );
                  }
                  setNote(
                    'This video has no sound, so the subtitles come from the text of the post.'
                  );
                  return;
                }
                let listening = false;
                const words = await listenToSpeech(
                  sound,
                  options,
                  (step) => {
                    listening = step.step === 'listening';
                    if (!signal.aborted) setStatus(speechStatus(step));
                  },
                  signal
                ).catch(() => {
                  throw new Error(
                    listening
                      ? 'This computer could not finish listening. Close other tabs, or use the text of the post.'
                      : 'The speech tool could not be downloaded. Check the internet connection, or use the text of the post.'
                  );
                });
                if (words.length === 0) {
                  throw new Error(
                    'No words were heard in this video. Use the text of the post or paste a script.'
                  );
                }
                const written =
                  options.language === 'hindi' && options.letters === 'english'
                    ? words.map((word) => ({ ...word, text: toHinglish(word.text) }))
                    : words;
                show(groupWords(written, style.words));
                setNote('Read the subtitles once: names and mixed Hindi and English can be wrong.');
              })
            }
          />
        ) : (
          <MusicTab
            draft={draft}
            music={music}
            hasSound={video.sound !== null}
            seconds={video.seconds}
            busy={busy}
            onChange={change}
            onMusic={(sound, name) => {
              setMusic(sound);
              change({
                musicName: name,
                musicStart: 0,
                musicVolume: video.sound ? MUSIC_UNDER_VOICE : MUSIC_ALONE,
              });
            }}
          />
        )}
      </div>
    </div>
  );
}

function speechStatus(step: SpeechStep): Status {
  if (step.step === 'listening') return { text: 'Listening to the video…' };
  return step.share === null
    ? { text: 'Getting ready…' }
    : { text: 'Downloading the free speech tool, only this once…', share: step.share };
}

function SubtitlesTab({
  draft,
  brand,
  hasSound,
  caption,
  activeCue,
  time,
  seconds,
  busy,
  onChange,
  onSeek,
  onStyle,
  onFillFromText,
  onListen,
}: {
  draft: EditDraft;
  brand: string | null;
  hasSound: boolean;
  caption: string;
  activeCue: SubtitleCue | undefined;
  time: number;
  seconds: number;
  busy: boolean;
  onChange: (next: Partial<EditDraft>) => void;
  onSeek: (time: number) => void;
  onStyle: (style: ReturnType<typeof findSubtitleStyle>) => void;
  onFillFromText: (text: string, from: 'caption' | 'script') => boolean;
  onListen: (options: {
    quality: SpeechQuality;
    language: SpokenLanguage;
    letters: Letters;
  }) => void;
}) {
  const [language, setLanguage] = useState<SpokenLanguage>('hindi');
  const [letters, setLetters] = useState<Letters>('english');
  const [accurate, setAccurate] = useState<boolean | null>(null);
  const [quality, setQuality] = useState<SpeechQuality>('light');
  const [scriptOpen, setScriptOpen] = useState(false);
  const [script, setScript] = useState('');

  useEffect(() => {
    let current = true;
    void canListenAccurately().then((can) => {
      if (!current) return;
      setAccurate(can);
      if (can) setQuality('accurate');
    });
    return () => {
      current = false;
    };
  }, []);

  const colours = [...new Set([...(brand ? [brand] : []), ...SUBTITLE_ACCENTS])];
  const sample = draft.cues[0] ? cueText(draft.cues[0]) : '';

  return (
    <div className="space-y-5">
      <section className="border-border space-y-3 rounded-lg border p-3">
        <Button
          variant="ai"
          className="w-full"
          onClick={() => onListen({ quality, language, letters })}
          disabled={busy || accurate === null}
        >
          <Sparkles className="size-4" />
          {draft.cues.length > 0 ? 'Make the subtitles again' : 'Make subtitles'}
        </Button>
        {hasSound ? (
          <>
            <div className="flex flex-wrap gap-x-6 gap-y-3">
              <Field label="Spoken in">
                <SegmentedControl
                  label="Language in the video"
                  options={SPOKEN}
                  value={language}
                  onChange={setLanguage}
                  disabled={busy}
                />
              </Field>
              {language === 'hindi' && (
                <Field label="Written like">
                  <SegmentedControl
                    label="Letters of the subtitles"
                    options={LETTERS}
                    value={letters}
                    onChange={setLetters}
                    disabled={busy}
                  />
                </Field>
              )}
            </div>
            {accurate && (
              <Field label="Speech tool">
                <SegmentedControl
                  label="Speech tool"
                  options={[
                    { value: 'accurate', label: 'Accurate' },
                    { value: 'light', label: 'Light' },
                  ]}
                  value={quality}
                  onChange={setQuality}
                  disabled={busy}
                />
              </Field>
            )}
            <p className="text-muted-foreground text-xs">
              The first time, this browser downloads a free speech tool (about{' '}
              {SPEECH_MODELS[quality].megabytes} MB). Your video stays on this computer.
              {accurate === false &&
                ' This computer can only use the light one, which makes more mistakes in Hindi.'}
            </p>
          </>
        ) : (
          <p className="text-muted-foreground text-xs">
            This video has no sound, so the words come from the text of the post.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {hasSound && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onFillFromText(caption, 'caption')}
              disabled={busy || !plainScript(caption)}
            >
              <FileText className="size-3.5" />
              Use the post text
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setScriptOpen((open) => !open)}
            aria-expanded={scriptOpen}
            disabled={busy}
          >
            <Captions className="size-3.5" />
            Paste a script
          </Button>
        </div>
        {scriptOpen && (
          <div className="space-y-2">
            <textarea
              value={script}
              onChange={(event) => setScript(event.target.value)}
              maxLength={SCRIPT_MAX_LENGTH}
              rows={4}
              aria-label="Script"
              placeholder="What is said or should be read in the video"
              disabled={busy}
              className={cn(inputClass, 'h-auto resize-y py-2')}
            />
            <Button
              size="sm"
              onClick={() => {
                if (onFillFromText(script, 'script')) setScriptOpen(false);
              }}
              disabled={busy || !plainScript(script)}
            >
              Make subtitles from it
            </Button>
          </div>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-medium">Style</h3>
        <div className="max-h-96 overflow-y-auto pr-1">
          <StyleGrid
            value={draft.styleId}
            accent={draft.accent}
            text={sample}
            onChange={onStyle}
            disabled={busy}
          />
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-3">
        <Field label="Colour">
          <div className="flex flex-wrap items-center gap-1.5">
            {colours.map((colour) => (
              <button
                key={colour}
                type="button"
                onClick={() => onChange({ accent: colour })}
                disabled={busy}
                aria-pressed={draft.accent === colour}
                aria-label={colour === brand ? 'Brand colour' : `Colour ${colour}`}
                title={colour === brand ? 'Brand colour' : undefined}
                className={cn(
                  'size-7 rounded-full border-2',
                  draft.accent === colour ? 'border-foreground' : 'border-border'
                )}
                style={{ backgroundColor: colour }}
              />
            ))}
            <input
              type="color"
              value={draft.accent}
              onChange={(event) => onChange({ accent: event.target.value })}
              disabled={busy}
              aria-label="Other colour"
              className="border-border size-7 cursor-pointer rounded border bg-transparent"
            />
          </div>
        </Field>
        <Slider
          label="Height on the video"
          min={10}
          max={92}
          // Up on the slider is up on the screen.
          value={Math.round(100 - draft.position * 100)}
          onChange={(value) => onChange({ position: (100 - value) / 100 })}
          disabled={busy}
        />
        <Slider
          label="Size"
          min={60}
          max={150}
          value={Math.round(draft.size * 100)}
          onChange={(value) => onChange({ size: value / 100 })}
          disabled={busy}
        />
      </section>

      {draft.cues.length > 0 && (
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium">Text and times</h3>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onChange({ cues: [] })}
              disabled={busy}
            >
              Remove all
            </Button>
          </div>
          <CueList
            cues={draft.cues}
            activeId={activeCue?.id}
            seconds={seconds}
            onChange={(cues) => onChange({ cues })}
            onSeek={onSeek}
            onAdd={() => {
              const start = Math.min(time, Math.max(0, seconds - 1));
              const [cue] = cuesFromText(
                'New text',
                { start, end: Math.min(seconds, start + 1.5) },
                2
              );
              onChange({ cues: [...draft.cues, cue].sort((a, b) => a.start - b.start) });
            }}
            disabled={busy}
          />
        </section>
      )}
    </div>
  );
}

function MusicTab({
  draft,
  music,
  hasSound,
  seconds,
  busy,
  onChange,
  onMusic,
}: {
  draft: EditDraft;
  music: AudioBuffer | null;
  hasSound: boolean;
  seconds: number;
  busy: boolean;
  onChange: (next: Partial<EditDraft>) => void;
  onMusic: (music: AudioBuffer | null, name: string | null) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    setLoading(true);
    setProblem(null);
    const sound = await decodeSound(file);
    setLoading(false);
    if (!sound || isSilent(sound)) {
      setProblem('There is no sound in this file that the browser can play. Try an MP3.');
      return;
    }
    onMusic(sound, file.name);
  }

  return (
    <div className="space-y-4">
      <Field label="Music file">
        <Input
          type="file"
          accept="audio/*,video/mp4"
          onChange={(event) => void pick(event.target.files?.[0])}
          disabled={busy || loading}
          aria-label="Music file"
          className="h-auto py-2"
        />
      </Field>
      {loading && <p className="text-muted-foreground text-sm">Reading the file…</p>}
      {problem && <Notice kind="error">{problem}</Notice>}
      <p className="text-muted-foreground text-xs">
        Only use music that you may use for a business. Film songs and hits can get a page’s reel
        muted. Meta’s Sound Collection has free music for Facebook and Instagram.
      </p>

      {music && (
        <>
          <div className="flex items-center gap-2 text-sm">
            <Music className="size-4 shrink-0" aria-hidden />
            <span className="min-w-0 truncate">{draft.musicName}</span>
            <Button variant="ghost" size="sm" onClick={() => onMusic(null, null)} disabled={busy}>
              Remove
            </Button>
          </div>
          <Slider
            label="Start the song at second"
            min={0}
            max={Math.max(0, Math.floor(music.duration) - 1)}
            value={draft.musicStart}
            onChange={(musicStart) => onChange({ musicStart })}
            disabled={busy}
          />
          <Slider
            label="Music volume"
            min={0}
            max={100}
            value={draft.musicVolume}
            onChange={(musicVolume) => onChange({ musicVolume })}
            disabled={busy}
          />
          {music.duration < seconds && (
            <p className="text-muted-foreground text-xs">
              The song is shorter than the video, so it starts again.
            </p>
          )}
        </>
      )}
      {hasSound && (
        <Slider
          label="The video’s own sound"
          min={0}
          max={100}
          value={draft.originalVolume}
          onChange={(originalVolume) => onChange({ originalVolume })}
          disabled={busy}
        />
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium">{label}</p>
      {children}
    </div>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  disabled: boolean;
}) {
  return (
    <label className="block space-y-1">
      <span className="flex justify-between text-xs font-medium">
        {label}
        <span className="text-muted-foreground tabular-nums">{value}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        disabled={disabled}
        className="accent-primary w-full"
      />
    </label>
  );
}

function Notice({ kind = 'info', children }: { kind?: 'info' | 'error'; children: ReactNode }) {
  return (
    <div
      role={kind === 'error' ? 'alert' : 'status'}
      className={cn(
        'rounded-lg border p-3 text-sm',
        kind === 'error'
          ? 'border-danger/40 bg-danger/10 text-danger'
          : 'border-border bg-surface-muted/50'
      )}
    >
      {children}
    </div>
  );
}
