'use client';

import Image from 'next/image';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { inputClass } from '@/shared/components/ui/input';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { cn } from '@/shared/lib/cn';
import {
  AI_CLIP_PROMPT_MAX_LENGTH,
  AI_CLIP_SECONDS,
  AI_DIALOGUE_MAX_LENGTH,
  AI_SPOKEN_LANGUAGES,
  clipCostUsd,
  type AiSpokenLanguage,
} from '../../config/ai-media';
import { makeClip } from '../../lib/ai-media.client';
import type { VideoShape } from '../../lib/ai-video/draw-frame';
import type { AiConsentItem } from '../../types/ai-media';
import type { PostMedia } from '../../types/post';
import { MediaPicker } from '../posts/composer/media-picker';
import { RunButton } from './run-button';

export const SHAPE_OPTIONS = [
  { value: 'portrait', label: 'Reel (9:16)' },
  { value: 'landscape', label: 'YouTube (16:9)' },
] as const satisfies readonly { value: VideoShape; label: string }[];

const SECONDS_OPTIONS = AI_CLIP_SECONDS.map((value) => ({
  value: String(value),
  label: `${value} s`,
}));
const LANGUAGE_OPTIONS = AI_SPOKEN_LANGUAGES.map((value) => ({ value, label: value }));
const PERSON_OPTIONS = [
  { value: 'no', label: 'No person' },
  { value: 'yes', label: 'Yes, a real person' },
] as const;

export function ClipForm({
  clientId,
  canMake,
  leftUsd,
  consents,
  onStarted,
}: {
  clientId: string;
  canMake: boolean;
  leftUsd: number;
  /** Approved ones only. */
  consents: AiConsentItem[];
  onStarted: (jobId: string) => void;
}) {
  const [prompt, setPrompt] = useState('');
  const [seconds, setSeconds] = useState<string>('8');
  const [shape, setShape] = useState<VideoShape>('portrait');
  const [dialogue, setDialogue] = useState('');
  const [language, setLanguage] = useState<AiSpokenLanguage>('Hinglish');
  const [reference, setReference] = useState<PostMedia | null>(null);
  const [person, setPerson] = useState<'yes' | 'no' | null>(null);
  const [consentId, setConsentId] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const costUsd = clipCostUsd(Number(seconds));
  const spoken = dialogue.trim();
  const referenceReady =
    !reference || person === 'no' || (person === 'yes' && consents.some((c) => c.id === consentId));

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const job = await makeClip(clientId, {
        prompt: prompt.trim(),
        seconds: Number(seconds),
        shape,
        ...(spoken ? { dialogue: spoken, dialogueLanguage: language } : {}),
        ...(reference
          ? {
              referenceMediaId: reference.id,
              realPerson: person === 'yes',
              ...(person === 'yes' ? { consentId } : {}),
            }
          : {}),
        shownCostUsd: costUsd,
      });
      onStarted(job.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <label className="block text-xs font-medium">
        What happens in the clip
        <textarea
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          maxLength={AI_CLIP_PROMPT_MAX_LENGTH}
          rows={4}
          placeholder="e.g. A shop owner in Jaipur packs an online order, smiles and looks at the phone. Morning light, slow camera."
          className={cn(inputClass, 'mt-1 h-auto py-2')}
        />
      </label>
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        <div>
          <p className="mb-1 text-xs font-medium">Length</p>
          <SegmentedControl
            label="Length"
            options={SECONDS_OPTIONS}
            value={seconds}
            onChange={setSeconds}
          />
        </div>
        <div>
          <p className="mb-1 text-xs font-medium">Shape</p>
          <SegmentedControl
            label="Shape"
            options={SHAPE_OPTIONS}
            value={shape}
            onChange={setShape}
          />
        </div>
      </div>
      <div className="space-y-2">
        <label className="block text-xs font-medium">
          An AI person says this (optional)
          <input
            value={dialogue}
            onChange={(event) => setDialogue(event.target.value)}
            maxLength={AI_DIALOGUE_MAX_LENGTH}
            placeholder="One short line"
            className={cn(inputClass, 'mt-1')}
          />
        </label>
        {spoken && (
          <>
            <SegmentedControl
              label="Language of the line"
              options={LANGUAGE_OPTIONS}
              value={language}
              onChange={setLanguage}
            />
            {language !== 'English' && (
              <p className="text-muted-foreground text-xs">
                Google promises only English here, so listen to the Hindi before you use it. For exact
                words, use the presenter with voice.
              </p>
            )}
          </>
        )}
      </div>

      <div className="space-y-2">
        <p className="text-xs font-medium">Picture to start from (optional)</p>
        {reference ? (
          <div className="flex items-center gap-3">
            <span className="bg-surface-muted relative size-16 overflow-hidden rounded-lg">
              <Image
                src={reference.url}
                alt="Chosen picture"
                fill
                unoptimized
                sizes="64px"
                className="object-cover"
              />
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setReference(null);
                setPerson(null);
              }}
            >
              Remove
            </Button>
          </div>
        ) : (
          <Button variant="secondary" size="sm" onClick={() => setPickerOpen(true)}>
            Choose a picture
          </Button>
        )}
        {reference && (
          <div className="space-y-2">
            <p className="text-xs font-medium">Is there a real person in this picture?</p>
            <SegmentedControl
              label="Is there a real person in this picture?"
              options={PERSON_OPTIONS}
              value={person ?? ('' as 'no')}
              onChange={setPerson}
            />
            {person === 'yes' &&
              (consents.length > 0 ? (
                <label className="block text-xs font-medium">
                  Whose recorded consent covers this?
                  <select
                    value={consentId}
                    onChange={(event) => setConsentId(event.target.value)}
                    className={cn(inputClass, 'mt-1')}
                  >
                    <option value="">Choose the person</option>
                    {consents.map((consent) => (
                      <option key={consent.id} value={consent.id}>
                        {consent.personName}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <p className="text-warning text-xs">
                  First add that person’s recorded consent below and have an admin approve it.
                </p>
              ))}
            <p className="text-muted-foreground text-xs">
              Never use a picture of a child or of a famous person.
            </p>
          </div>
        )}
      </div>

      <RunButton
        label="Make clip"
        costUsd={costUsd}
        leftUsd={leftUsd}
        canMake={canMake}
        ready={prompt.trim().length >= 10 && referenceReady}
        busy={busy}
        error={error}
        onClick={() => void start()}
      />

      <MediaPicker
        open={pickerOpen}
        alreadySelected={[]}
        onePictureFor="the clip"
        onClose={() => setPickerOpen(false)}
        onInsert={(media) => {
          const picture = media.find((entry) => entry.type === 'image');
          setError(picture ? null : 'Choose a picture, not a video.');
          if (picture) {
            setReference(picture);
            setPerson(null);
          }
        }}
      />
    </div>
  );
}
