'use client';

import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Card } from '@/shared/components/ui/card';
import { cn } from '@/shared/lib/cn';
import { formatAiCost } from '../../config/ai-media';
import { aiMediaUrl, deleteAiMedia } from '../../lib/ai-media.client';
import type { AiMediaJobItem } from '../../types/ai-media';

export function RunsList({
  clientId,
  jobs,
  voiceJobId,
  clipJobId,
  onPickVoice,
  onPickClip,
  onChanged,
}: {
  clientId: string;
  jobs: AiMediaJobItem[];
  voiceJobId: string | null;
  clipJobId: string | null;
  onPickVoice: (id: string | null) => void;
  onPickClip: (id: string | null) => void;
  onChanged: () => void;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function remove(id: string) {
    setBusyId(id);
    setError(null);
    try {
      await deleteAiMedia(clientId, id);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove this');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Card className="space-y-3">
      <h2 className="text-sm font-semibold">Voices and clips</h2>
      {error && (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
      {jobs.length === 0 && (
        <p className="text-muted-foreground text-sm">
          What you make appears here. Listen first, then use it in the video.
        </p>
      )}
      <ul className="space-y-3">
        {jobs.map((job) => {
          const picked = job.id === (job.kind === 'voice' ? voiceJobId : clipJobId);
          const pick = job.kind === 'voice' ? onPickVoice : onPickClip;
          const usable = job.status === 'ready' && !job.consentWithdrawn;
          const waiting = job.status === 'queued' || job.status === 'running';
          return (
            <li
              key={job.id}
              className={cn(
                'space-y-2 rounded-lg border p-3',
                picked ? 'border-primary' : 'border-border'
              )}
            >
              <p className="line-clamp-2 text-sm break-words">{job.prompt}</p>
              {waiting && (
                <p role="status" className="text-muted-foreground text-xs">
                  {job.kind === 'voice'
                    ? 'Making the voice…'
                    : 'Making the clip. You can leave this page; it will be here when you are back.'}
                </p>
              )}
              {job.status === 'failed' && (
                <p className="text-danger text-xs">
                  {job.error} {job.costUsd > 0 && `Counted: ${formatAiCost(job.costUsd)}.`}
                </p>
              )}
              {job.consentWithdrawn && (
                <p className="text-warning text-xs">
                  The person in this clip took their consent back, so it cannot be used.
                </p>
              )}
              {usable &&
                (job.kind === 'voice' ? (
                  <audio
                    controls
                    preload="none"
                    src={aiMediaUrl(clientId, `/${job.id}/file`)}
                    className="h-10 w-full"
                  />
                ) : (
                  <video
                    controls
                    playsInline
                    preload="metadata"
                    src={aiMediaUrl(clientId, `/${job.id}/file`)}
                    className="max-h-64 rounded-lg bg-black"
                  />
                ))}
              {!waiting && (
                <div className="flex flex-wrap items-center gap-2">
                  {usable && (
                    <Button
                      size="sm"
                      variant={picked ? 'primary' : 'secondary'}
                      aria-pressed={picked}
                      onClick={() => pick(picked ? null : job.id)}
                    >
                      {picked ? 'In the video' : 'Use in the video'}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Remove from the list"
                    disabled={busyId === job.id}
                    onClick={() => void remove(job.id)}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                  {job.status === 'ready' && (
                    <span className="text-muted-foreground ml-auto text-xs">
                      {job.seconds ? `${job.seconds.toFixed(0)} s, ` : ''}
                      {formatAiCost(job.costUsd)}
                    </span>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
