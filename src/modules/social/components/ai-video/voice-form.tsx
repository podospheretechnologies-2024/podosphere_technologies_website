'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { inputClass } from '@/shared/components/ui/input';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { cn } from '@/shared/lib/cn';
import {
  AI_SCRIPT_MAX_LENGTH,
  AI_VOICE_STYLES,
  AI_VOICES,
  voiceCostUsd,
  voiceSeconds,
} from '../../config/ai-media';
import { useAiStatus } from '../../hooks/use-ai-status';
import { generateReel } from '../../lib/ai.client';
import { makeVoice } from '../../lib/ai-media.client';
import { RunButton } from './run-button';

const STYLE_OPTIONS = AI_VOICE_STYLES.map(({ id, label }) => ({ value: id as string, label }));

export function VoiceForm({
  clientId,
  canMake,
  leftUsd,
  onStarted,
}: {
  clientId: string;
  canMake: boolean;
  leftUsd: number;
  onStarted: (jobId: string) => void;
}) {
  const { data: ai } = useAiStatus();
  const [idea, setIdea] = useState('');
  const [script, setScript] = useState('');
  const [voiceId, setVoiceId] = useState<string>(AI_VOICES[0].id);
  const [style, setStyle] = useState<string>(AI_VOICE_STYLES[0].id);
  const [busy, setBusy] = useState<'script' | 'voice' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const text = script.trim();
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
            ? `${text.length}/${AI_SCRIPT_MAX_LENGTH} letters, about ${Math.round(voiceSeconds(text) * 0.75)} seconds`
            : `Up to ${AI_SCRIPT_MAX_LENGTH} letters`}
        </span>
      </label>
      <label className="block text-xs font-medium">
        Voice
        <select
          value={voiceId}
          onChange={(event) => setVoiceId(event.target.value)}
          className={cn(inputClass, 'mt-1')}
        >
          {AI_VOICES.map((voice) => (
            <option key={voice.id} value={voice.id}>
              {voice.label}
            </option>
          ))}
        </select>
      </label>
      <div>
        <p className="mb-1 text-xs font-medium">Mood</p>
        <SegmentedControl label="Mood" options={STYLE_OPTIONS} value={style} onChange={setStyle} />
      </div>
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
              voiceId,
              style,
              shownCostUsd: costUsd,
            });
            onStarted(job.id);
          })
        }
      />
    </div>
  );
}
