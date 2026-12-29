'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Card } from '@/shared/components/ui/card';
import { inputClass } from '@/shared/components/ui/input';
import { cn } from '@/shared/lib/cn';
import {
  AI_CONSENT_MAX_BYTES,
  AI_CONSENT_NAME_MAX_LENGTH,
  AI_CONSENT_PURPOSE_MAX_LENGTH,
  consentSentence,
} from '../../config/ai-media';
import { addConsent, changeConsent } from '../../lib/ai-media.client';
import type { AiConsentItem } from '../../types/ai-media';
import { ConsentRow } from './consent-row';

export function ConsentsCard({
  clientId,
  clientName,
  consents,
  canApprove,
  onChanged,
}: {
  clientId: string;
  clientName: string;
  consents: AiConsentItem[];
  canApprove: boolean;
  onChanged: () => void;
}) {
  const [name, setName] = useState('');
  const [purpose, setPurpose] = useState('');
  const [recording, setRecording] = useState<File | null>(null);
  const [adult, setAdult] = useState(false);
  const [fileKey, setFileKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
      onChanged();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add() {
    if (!recording) return;
    if (recording.size > AI_CONSENT_MAX_BYTES) {
      setError('The recording is larger than 40 MB. Make a shorter one.');
      return;
    }
    const added = await run(() =>
      addConsent(clientId, { personName: name.trim(), purpose: purpose.trim(), recording })
    );
    if (added) {
      setName('');
      setPurpose('');
      setRecording(null);
      setAdult(false);
      setFileKey((key) => key + 1);
    }
  }

  return (
    <Card className="space-y-4">
      <div>
        <h2 className="text-sm font-semibold">Photos of real people: recorded consent</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          The ready-made presenters are not real people, so they need no consent. A clip from a
          photo of a real person, the founder too, needs that person’s own recording first.
        </p>
      </div>
      {error && (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
      {consents.map((consent) => (
        <ConsentRow
          key={consent.id}
          clientId={clientId}
          consent={consent}
          canApprove={canApprove}
          busy={busy}
          onChange={(action) => void run(() => changeConsent(clientId, consent.id, action))}
        />
      ))}

      <details className="border-border rounded-lg border p-3">
        <summary className="cursor-pointer text-sm font-medium">Add a consent recording</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <p className="bg-surface-muted rounded-lg p-3 text-sm sm:col-span-2">
            The person says this in the recording: “{consentSentence(clientName)}”
          </p>
          <label className="text-xs font-medium">
            Person’s name
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={AI_CONSENT_NAME_MAX_LENGTH}
              className={cn(inputClass, 'mt-1')}
            />
          </label>
          <label className="text-xs font-medium">
            What the videos are for
            <input
              value={purpose}
              onChange={(event) => setPurpose(event.target.value)}
              maxLength={AI_CONSENT_PURPOSE_MAX_LENGTH}
              placeholder="e.g. Instagram reels in January"
              className={cn(inputClass, 'mt-1')}
            />
          </label>
          <label className="text-xs font-medium sm:col-span-2">
            Recording (video or voice, up to 40 MB)
            <input
              key={fileKey}
              type="file"
              accept="video/mp4,video/quicktime,video/webm,audio/*"
              onChange={(event) => setRecording(event.target.files?.[0] ?? null)}
              className="mt-1 block w-full text-sm font-normal"
            />
          </label>
          <label className="flex items-start gap-2 text-sm sm:col-span-2">
            <input
              type="checkbox"
              checked={adult}
              onChange={(event) => setAdult(event.target.checked)}
              className="mt-1"
            />
            This person is 18 or older and made the recording themselves.
          </label>
          <div>
            <Button
              disabled={busy || !recording || !adult || name.trim().length < 2 || purpose.trim().length < 3}
              onClick={() => void add()}
            >
              {busy ? 'Saving…' : 'Save recording'}
            </Button>
          </div>
        </div>
      </details>
    </Card>
  );
}
