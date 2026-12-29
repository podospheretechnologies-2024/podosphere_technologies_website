'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { inputClass } from '@/shared/components/ui/input';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { cn } from '@/shared/lib/cn';
import {
  AI_SCRIPT_MAX_LENGTH,
  AI_VOICE_STYLES,
  AI_VOICES,
  usualVoiceSeconds,
  voiceCostUsd,
} from '../../config/ai-media';
import { useAiStatus } from '../../hooks/use-ai-status';
import { generateReel } from '../../lib/ai.client';
import { aiMediaUrl, makeVoice, saveCopiedSpeech } from '../../lib/ai-media.client';
import { isHindiText, speakInVoice } from '../../lib/copied-voice/copied-voice.client';
import type { AiConsentItem } from '../../types/ai-media';
import { RunButton } from './run-button';

const STYLE_OPTIONS = AI_VOICE_STYLES.map(({ id, label }) => ({ value: id as string, label }));

export function VoiceForm({
  clientId,
  canMake,
  leftUsd,
  copiedVoices,
  onStarted,
}: {
  clientId: string;
  canMake: boolean;
  leftUsd: number;
  /** Real voices whose owner said yes. */
  copiedVoices: AiConsentItem[];
  onStarted: (jobId: string) => void;
}) {
  const { data: ai } = useAiStatus();
  const [idea, setIdea] = useState('');
  const [script, setScript] = useState('');
  const [voiceId, setVoiceId] = useState<string>(AI_VOICES[0].id);
  const [style, setStyle] = useState<string>(AI_VOICE_STYLES[0].id);
  const [busy, setBusy] = useState<'script' | 'voice' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState('');
  const work = useRef<AbortController | null>(null);
  useEffect(() => () => work.current?.abort(), []);
  const text = script.trim();
  const copied = copiedVoices.find((voice) => voice.id === voiceId);
  // A copied voice that was withdrawn meanwhile is not in either list any more.
  const googleVoiceId = AI_VOICES.some((voice) => voice.id === voiceId) ? voiceId : AI_VOICES[0].id;
  const costUsd = voiceCostUsd(text);

  async function run(kind: 'script' | 'voice', work: () => Promise<void>) {
    setBusy(kind);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setBusy(null);
    }
  }

  /** Made on this computer: no service hears the recording and nothing is charged. */
  async function speakCopied(voice: AiConsentItem) {
    const controller = new AbortController();
    work.current = controller;
    setProgress('Starting');
    try {
      const response = await fetch(aiMediaUrl(clientId, `/consents/${voice.id}/recording`));
      if (!response.ok) throw new Error('The recording could not be loaded. Reload the page.');
      const speech = await speakInVoice(
        await response.blob(),
        text,
        ({ text: now, share }) => setProgress(`${now} (${Math.round(share * 100)}%)`),
        controller.signal
      );
      controller.signal.throwIfAborted();
      const job = await saveCopiedSpeech(clientId, voice.id, { script: text, speech });
      onStarted(job.id);
    } finally {
      setProgress('');
    }
  }

  return (
    <div className="space-y-4">
      {ai?.configured && (
        <label className="block text-xs font-medium">
          Idea (AI writes the text)
          <span className="mt-1 flex gap-2">
            <input
              value={idea}
              onChange={(event) => setIdea(event.target.value)}
              placeholder="e.g. Leads ka jawab 5 minute mein kyun dena chahiye"
              className={inputClass}
            />
            <Button
              variant="secondary"
              className="shrink-0"
              disabled={busy !== null || idea.trim().length === 0}
              onClick={() =>
                void run('script', async () => {
                  const reel = await generateReel({ content: idea.trim(), lengthSeconds: 30 });
                  setScript(reel.voiceover.slice(0, AI_SCRIPT_MAX_LENGTH));
                })
              }
            >
              {busy === 'script' ? 'Writing…' : 'Write text'}
            </Button>
          </span>
        </label>
      )}
      <label className="block text-xs font-medium">
        What the presenter says
        <textarea
          value={script}
          onChange={(event) => setScript(event.target.value)}
          maxLength={AI_SCRIPT_MAX_LENGTH}
          rows={5}
          placeholder="Hindi, Hinglish or English. Write numbers the way they are spoken."
          className={cn(inputClass, 'mt-1 h-auto py-2')}
        />
        <span className="text-muted-foreground mt-1 block font-normal">
          {text
            ? `${text.length}/${AI_SCRIPT_MAX_LENGTH} letters, about ${usualVoiceSeconds(text)} seconds`
            : `Up to ${AI_SCRIPT_MAX_LENGTH} letters`}
        </span>
      </label>
      <label className="block text-xs font-medium">
        Voice
        <select
          value={copied?.id ?? googleVoiceId}
          onChange={(event) => setVoiceId(event.target.value)}
          className={cn(inputClass, 'mt-1')}
        >
          <optgroup label="Google voices">
            {AI_VOICES.map((voice) => (
              <option key={voice.id} value={voice.id}>
                {voice.label}
              </option>
            ))}
          </optgroup>
          {copiedVoices.length > 0 && (
            <optgroup label="Copied voices (free, Hindi)">
              {copiedVoices.map((voice) => (
                <option key={voice.id} value={voice.id}>
                  {voice.personName}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      {copied ? (
        <div className="space-y-2">
          <p className="text-muted-foreground text-xs">
            Only for: {copied.purpose}. This voice reads Hindi letters, so write English words and
            numbers in Hindi letters too, like वेबसाइट or दो हज़ार.
          </p>
          <Button
            variant="ai"
            disabled={busy !== null || !isHindiText(text)}
            onClick={() => void run('voice', () => speakCopied(copied))}
          >
            {busy === 'voice' ? 'Making the voice…' : 'Make voice, free'}
          </Button>
          {progress && (
            <p role="status" className="text-muted-foreground text-xs">
              {progress}. Keep this tab open.{' '}
              <button
                type="button"
                onClick={() => work.current?.abort(new Error('Stopped.'))}
                className="text-primary underline"
              >
                Stop
              </button>
            </p>
          )}
          {error && (
            <p role="alert" className="text-danger text-sm">
              {error}
            </p>
          )}
        </div>
      ) : (
        <div>
          <p className="mb-1 text-xs font-medium">Mood</p>
          <SegmentedControl
            label="Mood"
            options={STYLE_OPTIONS}
            value={style}
            onChange={setStyle}
          />
        </div>
      )}
      {!copied && (
        <RunButton
          label="Make voice"
          costUsd={costUsd}
          leftUsd={leftUsd}
          canMake={canMake}
          ready={text.length >= 2}
          busy={busy === 'voice'}
          error={error}
          onClick={() =>
            void run('voice', async () => {
              const job = await makeVoice(clientId, {
                script: text,
                voiceId: googleVoiceId,
                style,
                shownCostUsd: costUsd,
              });
              onStarted(job.id);
            })
          }
        />
      )}
    </div>
  );
}
