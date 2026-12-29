'use client';

import { UserRoundPlus } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useState, type ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import {
  INSTAGRAM_MAX_COLLABORATORS,
  INSTAGRAM_MAX_TAGS,
  instagramNames,
  type InstagramOptions,
  type InstagramTrial,
} from '../../../../config/channel-options';
import { instagramHas, type InstagramOption } from '../../../../config/publish-rules/instagram';
import { useInstagramLocation } from '../../../../hooks/use-instagram-location';
import type { PostMedia } from '../../../../types/post';
import { NameList } from './instagram-names';

const InstagramTagDialog = dynamic(() =>
  import('./instagram-tag-dialog').then((module) => module.InstagramTagDialog)
);

interface SectionProps {
  value: InstagramOptions;
  onChange: (value: InstagramOptions) => void;
  media: PostMedia[];
  /** Why Instagram would refuse this option as it is now. */
  problem: string | undefined;
  disabled: boolean;
}

/** One option of the panel with its name, and what is wrong with it. */
export function OptionSection({
  title,
  problem,
  children,
}: {
  title: string;
  problem?: string;
  children: ReactNode;
}) {
  return (
    <div role="group" aria-label={title} className="border-border space-y-2 border-t pt-3">
      <p className="text-sm font-medium">{title}</p>
      {children}
      {problem && (
        <p role="alert" className="text-danger text-xs">
          {problem}
        </p>
      )}
    </div>
  );
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground text-xs">{children}</p>;
}

export function CollaboratorsSection({ value, onChange, media, problem, disabled }: SectionProps) {
  const names = value.collaborators ?? [];
  return (
    <OptionSection title="Collaborators" problem={problem}>
      <NameList
        title="Collaborators"
        label="Add a collaborator"
        names={names}
        max={INSTAGRAM_MAX_COLLABORATORS}
        onChange={(collaborators) => onChange({ ...value, collaborators })}
        canAdd={instagramHas('collaborators', media) && !value.trial}
        disabled={disabled}
      />
      {value.trial && names.length === 0 ? (
        <Hint>Not with a trial reel. Turn the trial off to invite somebody.</Hint>
      ) : names.length === 0 ? (
        <Hint>
          Up to {INSTAGRAM_MAX_COLLABORATORS} accounts that show this post as their own too.
        </Hint>
      ) : (
        <Hint>
          They get an invitation and have to accept it on Instagram. A post that repeats invites
          them again each time. We cannot check a name beforehand, and with a wrong one Instagram
          may refuse the whole post, so copy it from their profile.
        </Hint>
      )}
    </OptionSection>
  );
}

export function TagsSection({ value, onChange, media, problem, disabled }: SectionProps) {
  const [open, setOpen] = useState(false);
  const tags = value.userTags ?? [];
  const pictures = media.flatMap((item, index) =>
    item.type === 'image' ? [{ media: item, slide: index + 1 }] : []
  );
  const [video] = media.length === 1 && media[0].type === 'video' ? media : [];
  const onPictures = tags.filter((tag) => pictures.some(({ media: { id } }) => id === tag.mediaId));
  const others = tags.filter((tag) => !onPictures.includes(tag));

  return (
    <OptionSection title="Tag people" problem={problem}>
      {video ? (
        <NameList
          title="Tag people"
          label="Tag somebody in this video"
          names={tags.map((tag) => tag.username)}
          max={INSTAGRAM_MAX_TAGS}
          onChange={(names) =>
            onChange({
              ...value,
              userTags: names.map((username) => ({ mediaId: video.id, username })),
            })
          }
          canAdd
          disabled={disabled}
        />
      ) : (
        <>
          {onPictures.length > 0 && (
            <ul className="space-y-0.5 text-sm">
              {pictures.map(({ media: { id }, slide }) => {
                const names = tags.flatMap((tag) => (tag.mediaId === id ? [tag.username] : []));
                return names.length === 0 ? null : (
                  <li key={id} className="break-words">
                    {media.length > 1 && (
                      <span className="text-muted-foreground">Slide {slide}: </span>
                    )}
                    {instagramNames(names)}
                  </li>
                );
              })}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            {pictures.length > 0 && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setOpen(true)}
                disabled={disabled}
              >
                <UserRoundPlus className="size-3.5" aria-hidden />
                {onPictures.length > 0
                  ? 'Change tags'
                  : pictures.length > 1
                    ? 'Tag people on the pictures'
                    : 'Tag people on the picture'}
              </Button>
            )}
            {others.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onChange({ ...value, userTags: onPictures })}
                disabled={disabled}
              >
                Remove the tags on videos
              </Button>
            )}
          </div>
        </>
      )}
      <Hint>
        {media.length > 1 && pictures.length < media.length
          ? 'Only on pictures: Instagram has no tags on a video in a carousel. '
          : ''}
        Only public accounts can be tagged. If Instagram refuses a tag, the post still goes out
        without it and we tell the team.
      </Hint>
      {open && (
        <InstagramTagDialog
          pictures={pictures}
          tags={onPictures}
          onSave={(next) => onChange({ ...value, userTags: [...others, ...next] })}
          onClose={() => setOpen(false)}
        />
      )}
    </OptionSection>
  );
}

export function LocationSection({
  value,
  onChange,
  media,
  problem,
  disabled,
  integrationId,
}: SectionProps & { integrationId: string }) {
  const fits = instagramHas('location', media);
  const { data, error, isValidating, mutate } = useInstagramLocation(integrationId, fits);
  const place = data?.location;
  const { locationId, locationName } = value;
  // The channel was connected to another Page since, or that Page has no address any more.
  const isOld = Boolean(locationId && data && place?.id !== locationId);
  const remove = () => onChange({ ...value, locationId: undefined, locationName: undefined });

  return (
    <OptionSection title="Location" problem={problem}>
      {fits && place && !isOld ? (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={locationId === place.id}
            onChange={(event) =>
              event.target.checked
                ? onChange({ ...value, locationId: place.id, locationName: place.name })
                : remove()
            }
            disabled={disabled}
            className="mt-1"
          />
          <span className="min-w-0">
            Use {place.name}&apos;s location
            {place.address && (
              <span className="text-muted-foreground block text-xs">{place.address}</span>
            )}
          </span>
        </label>
      ) : locationId ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="min-w-0 break-words">{locationName ?? 'Chosen earlier'}</span>
          <Button variant="ghost" size="sm" onClick={remove} disabled={disabled}>
            Remove
          </Button>
        </div>
      ) : null}
      {isOld && (
        <p role="alert" className="text-danger text-xs">
          This is no longer the address of the connected Facebook Page. Remove it first.
        </p>
      )}
      {fits && error ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-danger text-xs">
            Could not look up the address.{error instanceof Error ? ` ${error.message}` : ''}
          </p>
          <Button variant="ghost" size="sm" onClick={() => void mutate()} disabled={isValidating}>
            Try again
          </Button>
        </div>
      ) : fits && !data ? (
        <Hint>Looking up the address of the Facebook Page…</Hint>
      ) : fits && !place && !locationId ? (
        <Hint>
          The connected Facebook Page has no address. Add one in the Page settings to use it here.
        </Hint>
      ) : null}
    </OptionSection>
  );
}

const TRIALS = [
  { value: 'off', label: 'Off' },
  { value: 'MANUAL', label: 'I decide' },
  { value: 'SS_PERFORMANCE', label: 'Automatic' },
] as const satisfies readonly { value: InstagramTrial | 'off'; label: string }[];

const TRIAL_HINTS: Record<InstagramTrial | 'off', string> = {
  off: 'Off: a normal reel, shown to your followers right away.',
  MANUAL:
    "Shown first to people who don't follow you. You decide in the Instagram app if your followers see it too.",
  SS_PERFORMANCE:
    "Shown first to people who don't follow you. If it does well, Instagram shows it to your followers by itself.",
};

export function TrialSection({ value, onChange, media, problem, disabled }: SectionProps) {
  const blocked = !value.trial && Boolean(value.collaborators?.length);
  const fits = instagramHas('trial', media);
  return (
    <OptionSection title="Trial reel" problem={problem}>
      {fits ? (
        <SegmentedControl
          label="Trial reel"
          options={TRIALS}
          value={value.trial ?? 'off'}
          onChange={(next) => onChange({ ...value, trial: next === 'off' ? undefined : next })}
          disabled={disabled || blocked}
        />
      ) : (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onChange({ ...value, trial: undefined })}
          disabled={disabled}
        >
          Turn the trial off
        </Button>
      )}
      <Hint>
        {blocked
          ? 'Not together with collaborators. Remove them to try this.'
          : TRIAL_HINTS[value.trial ?? 'off']}
        {value.trial ? ' Not every account can make trial reels.' : ''}
      </Hint>
    </OptionSection>
  );
}

const NAMES: Record<InstagramOption, string> = {
  collaborators: 'collaborators',
  tags: 'tagged people',
  location: 'a location',
  trial: 'a trial reel',
  sound: 'a sound from Instagram',
};

const list = (options: InstagramOption[], word: 'and' | 'or') =>
  options.map((option) => NAMES[option]).join(` ${word} `);

/** Says what is missing from the panel and why, in one place instead of under five headings. */
export function hiddenNotes(hidden: readonly InstagramOption[], media: PostMedia[]): string[] {
  if (media.length === 0) {
    return ['Attach a picture or a video first. Then you can add collaborators, tags and more.'];
  }
  const feed = hidden.filter((option) => option === 'collaborators' || option === 'location');
  const reel = hidden.filter((option) => option === 'trial' || option === 'sound');
  return [
    ...(hidden.includes('tags') ? ['Instagram has no tags on videos in a carousel.'] : []),
    ...(feed.length > 0 ? [`Instagram stories cannot have ${list(feed, 'or')}.`] : []),
    ...(reel.length > 0 ? [`For ${list(reel, 'and')}, attach one video that is not a story.`] : []),
  ];
}
