'use client';

import { Music, Play, Square } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import {
  INSTAGRAM_FULL_VOLUME,
  instagramSoundName,
  withoutSound,
  type InstagramOptions,
} from '../../../../config/channel-options';
import {
  instagramHas,
  instagramOptionProblems,
  type InstagramOption,
} from '../../../../config/publish-rules/instagram';
import { useDebounced } from '../../../../hooks/use-inbox';
import { useInstagramAudio } from '../../../../hooks/use-instagram-audio';
import {
  INSTAGRAM_AUDIO_QUERY_MAX_LENGTH,
  type InstagramAudioItem,
  type InstagramAudioKind,
} from '../../../../types/instagram-audio';
import {
  CollaboratorsSection,
  hiddenNotes,
  LocationSection,
  OptionSection,
  TagsSection,
  TrialSection,
} from './instagram-sections';
import { PanelFrame } from './panel-frame';
import type { ChannelOptionsPanelProps } from './panel-props';

const SEARCH_DELAY_MS = 400;

const KINDS = [
  { value: 'music', label: 'Music' },
  { value: 'original_sound', label: 'Original sounds' },
] as const;

/** 75 seconds as "1:15". */
export function soundLength(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** The options with another sound; the volumes stay as they are. */
export function withSound(value: InstagramOptions, sound: InstagramAudioItem): InstagramOptions {
  return {
    ...value,
    audioId: sound.id,
    audioTitle: sound.title ?? undefined,
    audioArtist: sound.artist ?? undefined,
  };
}

const IS_SET: Record<InstagramOption, (value: InstagramOptions) => boolean> = {
  collaborators: (value) => Boolean(value.collaborators?.length),
  tags: (value) => Boolean(value.userTags?.length),
  location: (value) => Boolean(value.locationId),
  trial: (value) => Boolean(value.trial),
  sound: (value) => Boolean(value.audioId),
};
const OPTIONS = Object.keys(IS_SET) as InstagramOption[];

/** Who shares the post, who is on it, where it is, who sees it first and what it sounds like. */
export function InstagramPanel({
  value,
  onChange,
  integration,
  media,
  disabled,
}: ChannelOptionsPanelProps<'instagram'>) {
  // An option that is set stays visible when the files no longer fit, so that it can be removed.
  const hidden = OPTIONS.filter((option) => !instagramHas(option, media) && !IS_SET[option](value));
  const shows = (option: InstagramOption) => !hidden.includes(option);
  const problems = instagramOptionProblems({ content: '', media, options: { instagram: value } });
  const section = (option: InstagramOption) => ({
    value,
    onChange,
    media,
    problem: problems[option],
    disabled,
  });

  return (
    <PanelFrame integration={integration}>
      {shows('collaborators') && <CollaboratorsSection {...section('collaborators')} />}
      {shows('tags') && <TagsSection {...section('tags')} />}
      {shows('location') && (
        <LocationSection {...section('location')} integrationId={integration.id} />
      )}
      {shows('trial') && <TrialSection {...section('trial')} />}
      {shows('sound') && <SoundSection {...section('sound')} integrationId={integration.id} />}
      {hidden.length > 0 && (
        <p className="border-border text-muted-foreground border-t pt-3 text-xs">
          {hiddenNotes(hidden, media).join(' ')}
        </p>
      )}
    </PanelFrame>
  );
}

/** A sound of Instagram's own catalogue for a reel. */
function SoundSection({
  value,
  onChange,
  media,
  problem,
  disabled,
  integrationId,
}: Pick<ChannelOptionsPanelProps<'instagram'>, 'value' | 'onChange' | 'media' | 'disabled'> & {
  problem: string | undefined;
  integrationId: string;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const chosen = Boolean(value.audioId);
  const fits = instagramHas('sound', media);

  return (
    <OptionSection title="Sound from Instagram" problem={problem}>
      <div className="flex flex-wrap items-center gap-2">
        {chosen && (
          <span className="flex min-w-0 items-center gap-1.5 text-sm">
            <Music className="size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{instagramSoundName(value)}</span>
          </span>
        )}
        {fits && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setOpen((current) => !current)}
            disabled={disabled}
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
          >
            {open ? 'Close the list' : chosen ? 'Change' : 'Choose a sound'}
          </Button>
        )}
        {chosen && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onChange(withoutSound(value))}
            disabled={disabled}
            aria-label="Remove the sound"
          >
            Remove
          </Button>
        )}
      </div>

      {fits && open && (
        <SoundPicker
          id={listId}
          integrationId={integrationId}
          chosenId={value.audioId}
          onUse={(sound) => {
            onChange(withSound(value, sound));
            setOpen(false);
          }}
          disabled={disabled}
        />
      )}

      {fits && chosen && (
        <>
          <VolumeField
            label="Sound volume"
            value={value.audioVolume}
            onChange={(audioVolume) => onChange({ ...value, audioVolume })}
            disabled={disabled}
          />
          <VolumeField
            label="Video's own volume"
            value={value.videoVolume}
            onChange={(videoVolume) => onChange({ ...value, videoVolume })}
            disabled={disabled}
          />
        </>
      )}

      <p className="text-muted-foreground text-xs">
        This sound plays only on Instagram, and you hear it with the video once the reel is live.
        For Facebook, use &quot;Music &amp; subtitles&quot; under the video. Music inside the video
        plays here too, so turn the video&apos;s own volume down if you use both. Instagram only
        offers sounds cleared for business use.
      </p>
    </OptionSection>
  );
}

function VolumeField({
  label,
  value = INSTAGRAM_FULL_VOLUME,
  onChange,
  disabled,
}: {
  label: string;
  value: number | undefined;
  onChange: (value: number) => void;
  disabled: boolean;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        <span className="text-muted-foreground text-xs tabular-nums">{value}%</span>
      </span>
      <input
        type="range"
        min={1}
        max={INSTAGRAM_FULL_VOLUME}
        value={value}
        onChange={(event) => onChange(event.target.valueAsNumber)}
        disabled={disabled}
        className="accent-primary block w-full disabled:opacity-50"
      />
    </label>
  );
}

function SoundPicker({
  id,
  integrationId,
  chosenId,
  onUse,
  disabled,
}: {
  id: string;
  integrationId: string;
  chosenId: string | undefined;
  onUse: (sound: InstagramAudioItem) => void;
  disabled: boolean;
}) {
  const [kind, setKind] = useState<InstagramAudioKind>('music');
  const [search, setSearch] = useState('');
  const query = useDebounced(search.trim(), SEARCH_DELAY_MS);

  return (
    <div id={id} className="border-border space-y-2 rounded-lg border p-2">
      <SegmentedControl
        label="Kind of sound"
        options={KINDS}
        value={kind}
        onChange={setKind}
        disabled={disabled}
      />
      <Input
        type="search"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        maxLength={INSTAGRAM_AUDIO_QUERY_MAX_LENGTH}
        placeholder="Search by title or artist"
        aria-label="Search sounds"
        disabled={disabled}
      />
      {/* A new list starts from scratch, which also stops the preview of a sound that is gone. */}
      <SoundList
        key={`${kind} ${query}`}
        integrationId={integrationId}
        kind={kind}
        query={query}
        chosenId={chosenId}
        onUse={onUse}
        disabled={disabled}
      />
    </div>
  );
}

export function SoundList({
  integrationId,
  kind,
  query,
  chosenId,
  onUse,
  disabled,
}: {
  integrationId: string;
  kind: InstagramAudioKind;
  query: string;
  chosenId: string | undefined;
  onUse: (sound: InstagramAudioItem) => void;
  disabled: boolean;
}) {
  const { data, error, isValidating, mutate } = useInstagramAudio(integrationId, kind, query);
  // One player for the whole list. The browser stops it when the list leaves the page.
  const player = useRef<HTMLAudioElement>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);

  function togglePreview({ id, previewUrl }: InstagramAudioItem) {
    const audio = player.current;
    if (!audio || !previewUrl) return;
    setPreviewFailed(false);
    if (playingId === id) {
      audio.pause();
      setPlayingId(null);
      return;
    }
    audio.src = previewUrl;
    setPlayingId(id);
    audio.play().catch((playError: unknown) => {
      // Stopped, or another preview was started meanwhile.
      if (playError instanceof DOMException && playError.name === 'AbortError') return;
      setPlayingId(null);
      setPreviewFailed(true);
    });
  }

  if (error) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p role="alert" className="text-danger text-xs">
          Could not load the sounds.{error instanceof Error ? ` ${error.message}` : ''}
        </p>
        <Button variant="ghost" size="sm" onClick={() => void mutate()} disabled={isValidating}>
          Try again
        </Button>
      </div>
    );
  }
  if (!data) return <p className="text-muted-foreground text-xs">Loading sounds…</p>;
  if (data.sounds.length === 0) {
    return (
      <p className="text-muted-foreground text-xs">
        {query
          ? 'No sounds found. Try other words.'
          : 'Instagram has no trending sounds right now.'}
      </p>
    );
  }

  return (
    <div className="space-y-1.5">
      <p className="text-muted-foreground text-xs">
        {query ? `Results for "${query}"` : 'Trending on Instagram now'}
      </p>
      <ul className="max-h-72 space-y-1 overflow-y-auto">
        {data.sounds.map((sound) => {
          const title = sound.title ?? 'Sound without a title';
          const playing = playingId === sound.id;
          const details = [sound.artist, sound.seconds && soundLength(sound.seconds)];
          return (
            <li key={sound.id} className="flex items-center gap-2 py-1">
              {sound.cover ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={sound.cover}
                  alt=""
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="size-10 shrink-0 rounded-md object-cover"
                />
              ) : (
                <span className="bg-surface-muted grid size-10 shrink-0 place-items-center rounded-md">
                  <Music className="text-muted-foreground size-4" aria-hidden />
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{title}</span>
                <span className="text-muted-foreground block truncate text-xs">
                  {details.filter(Boolean).join(' · ')}
                </span>
              </span>
              {sound.previewUrl && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => togglePreview(sound)}
                  disabled={disabled && !playing}
                  aria-label={`${playing ? 'Stop' : 'Play'} ${title}`}
                  className="px-2"
                >
                  {playing ? (
                    <Square className="size-3.5" aria-hidden />
                  ) : (
                    <Play className="size-3.5" aria-hidden />
                  )}
                </Button>
              )}
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onUse(sound)}
                disabled={disabled || sound.id === chosenId}
                aria-label={sound.id === chosenId ? `${title} is chosen` : `Use ${title}`}
              >
                {sound.id === chosenId ? 'Chosen' : 'Use'}
              </Button>
            </li>
          );
        })}
      </ul>
      <audio ref={player} onEnded={() => setPlayingId(null)} hidden />
      {previewFailed && (
        <p role="alert" className="text-danger text-xs">
          This preview could not be played. You can still use the sound.
        </p>
      )}
    </div>
  );
}
