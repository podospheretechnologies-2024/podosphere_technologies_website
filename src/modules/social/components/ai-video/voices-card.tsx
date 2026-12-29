'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Card } from '@/shared/components/ui/card';
import { inputClass } from '@/shared/components/ui/input';
import { cn } from '@/shared/lib/cn';
import {
  AI_CONSENT_NAME_MAX_LENGTH,
  AI_CONSENT_PURPOSE_MAX_LENGTH,
  AI_VOICE_SAMPLE_MIN_SECONDS,
} from '../../config/ai-media';
import { changeConsent, sendVoiceRecording, startVoice } from '../../lib/ai-media.client';
import { decodeRecording } from '../../lib/copied-voice/copied-voice.client';
import type { AiConsentItem, VoiceToRecord } from '../../types/ai-media';
import { ConsentRow } from './consent-row';
import { VoiceRecorder } from './voice-recorder';

export function VoicesCard({
  clientId,
  voices,
  on,
  canApprove,
  onChanged,
}: {
  clientId: string;
  voices: AiConsentItem[];
  /** Without a monthly limit a voice can only be taken back. */
  on: boolean;
  canApprove: boolean;
  onChanged: () => void;
}) {
  const [name, setName] = useState('');
  const [purpose, setPurpose] = useState('');
  const [adult, setAdult] = useState(false);
  const [toRecord, setToRecord] = useState<VoiceToRecord | null>(null);
  const [recording, setRecording] = useState<{ blob: Blob; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const recordingUrl = recording?.url;
  useEffect(
    () => () => {
      if (recordingUrl) URL.revokeObjectURL(recordingUrl);
    },
    [recordingUrl]
  );

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  function startAgain() {
    setToRecord(null);
    setRecording(null);
    setError(null);
  }

  return (
    <Card className="space-y-4 self-start">
      <div>
        <h2 className="text-sm font-semibold">Copy a real voice (free, Hindi)</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Only the owner of a voice can add it, by reading a sentence with a new code here. The copy
          works for this client only, and is deleted when the owner takes the yes back.
        </p>
      </div>
      {error && (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
      {voices.map((voice) => (
        <ConsentRow
          key={voice.id}
          clientId={clientId}
          consent={voice}
          canApprove={canApprove && on}
          busy={busy}
          onChange={(action) =>
            void run(async () => {
              await changeConsent(clientId, voice.id, action);
              onChanged();
            })
          }
        />
      ))}

      {on && (
        <details className="border-border rounded-lg border p-3">
          <summary className="cursor-pointer text-sm font-medium">Add a voice</summary>
          {toRecord ? (
            <div className="mt-3 space-y-3">
              <p className="bg-surface-muted rounded-lg p-3 text-sm">“{toRecord.sentence}”</p>
              <p className="text-muted-foreground text-xs">
                {name.trim()} reads this out, in a quiet room and close to the microphone. The code
                works for 30 minutes.
              </p>
              <VoiceRecorder
                disabled={busy}
                onError={setError}
                onRecorded={(blob) =>
                  void run(async () => {
                    setRecording(null);
                    const { duration } = await decodeRecording(blob);
                    if (duration < AI_VOICE_SAMPLE_MIN_SECONDS) {
                      throw new Error('That was too short. Read the whole sentence.');
                    }
                    setRecording({ blob, url: URL.createObjectURL(blob) });
                  })
                }
              />
              {recording && <audio controls src={recording.url} className="w-full" />}
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={busy || !recording}
                  onClick={() =>
                    void run(async () => {
                      if (!recording) return;
                      await sendVoiceRecording(clientId, toRecord.id, recording.blob);
                      startAgain();
                      setName('');
                      setPurpose('');
                      setAdult(false);
                      onChanged();
                    })
                  }
                >
                  {busy ? 'Saving…' : 'Save my voice'}
                </Button>
                <Button variant="ghost" disabled={busy} onClick={startAgain}>
                  New code
                </Button>
              </div>
            </div>
          ) : (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-medium">
                Your name
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={AI_CONSENT_NAME_MAX_LENGTH}
                  className={cn(inputClass, 'mt-1')}
                />
              </label>
              <label className="text-xs font-medium">
                What your voice may be used for
                <input
                  value={purpose}
                  onChange={(event) => setPurpose(event.target.value)}
                  maxLength={AI_CONSENT_PURPOSE_MAX_LENGTH}
                  placeholder="e.g. Instagram reels of this brand"
                  className={cn(inputClass, 'mt-1')}
                />
              </label>
              <label className="flex items-start gap-2 text-sm sm:col-span-2">
                <input
                  type="checkbox"
                  checked={adult}
                  onChange={(event) => setAdult(event.target.checked)}
                  className="mt-1"
                />
                This is my own voice and I am 18 or older.
              </label>
              <div>
                <Button
                  disabled={busy || !adult || name.trim().length < 2 || purpose.trim().length < 3}
                  onClick={() =>
                    void run(async () => {
                      setRecording(null);
                      setToRecord(
                        await startVoice(clientId, {
                          personName: name.trim(),
                          purpose: purpose.trim(),
                        })
                      );
                    })
                  }
                >
                  Show the sentence
                </Button>
              </div>
            </div>
          )}
        </details>
      )}
      <p className="text-muted-foreground text-xs">
        Voice maker: Pocket TTS Hindi by Saryps Labs, CC BY 4.0. It runs on this computer.
      </p>
    </Card>
  );
}
