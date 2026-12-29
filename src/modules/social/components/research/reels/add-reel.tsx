'use client';

import { Upload, X } from 'lucide-react';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { cn } from '@/shared/lib/cn';
import { REEL_LIMITS } from '../../../config/research';
import { useFileDrop } from '../../../hooks/use-file-drop';
import { useLeaveWarning } from '../../../hooks/use-leave-warning';
import { errorText } from '../../../lib/ai-team.client';
import { reelCode, reelFileProblem } from '../../../lib/research-reels';
import { addReel, linkOfError, uploadReel } from '../../../lib/research-reels.client';
import { UNSUPPORTED_FILE_HELP, unsupportedByName } from '../../../lib/unsupported-file';
import type { ReelChoice, ReelOverview } from '../../../types/research';
import { Problem } from '../../ai-team/team-ui';
import { Panel } from '../../growth/growth-ui';
import { ReelChoices } from './reel-choices';

interface AddReelProps {
  clientId: string;
  overview: ReelOverview;
  /** The list has to be read again. */
  onAdded: () => Promise<unknown>;
  onUploading: (isUploading: boolean) => void;
  /** For the reel that was added, and one that is there already. */
  onOpenStudy: (id: string) => void;
  onOpenCompetitors: () => void;
}

/** What runs: a file with how far it is, a link, or the key of a reel in the list. */
type Work =
  { kind: 'file'; name: string; progress: number } | { kind: 'link' | 'pick'; key: string };

const UPLOAD_QUESTION = 'Stop the upload and leave?';

/** Three ways to add a reel. None of them costs AI credit. */
export function AddReel({
  clientId,
  overview,
  onAdded,
  onUploading,
  onOpenStudy,
  onOpenCompetitors,
}: AddReelProps) {
  const area = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const upload = useRef<AbortController | null>(null);
  const [work, setWork] = useState<Work | null>(null);
  const [typed, setTyped] = useState('');
  /** The next file is the video of this reel, because Instagram did not give it. */
  const [missing, setMissing] = useState<string | null>(null);
  const [error, setError] = useState<{ text: string; notKnown: boolean } | null>(null);
  const isFull = overview.studies.length >= REEL_LIMITS.count;

  const isUploading = work?.kind === 'file';
  useLeaveWarning(isUploading, { question: UPLOAD_QUESTION });

  /** False when the person has gone to another tab, page or client. */
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
      upload.current?.abort();
    };
  }, []);

  const tellUploading = useEffectEvent(onUploading);
  useEffect(() => {
    if (!isUploading) return;
    tellUploading(true);
    return () => tellUploading(false);
  }, [isUploading]);

  async function run(next: Work, add: () => Promise<{ id: string }>) {
    setWork(next);
    setError(null);
    try {
      const { id } = await add();
      await onAdded();
      if (isHere.current) onOpenStudy(id);
    } catch (addError) {
      const about = linkOfError(addError);
      if (about) setMissing(about.link);
      const isStopped = addError instanceof DOMException && addError.name === 'AbortError';
      if (!isStopped) {
        setError({ text: errorText(addError), notKnown: about?.notKnown ?? false });
      }
    }
    setWork(null);
  }

  function sendFile(file: File) {
    if (work) return;
    const known = unsupportedByName(file);
    const problem = known === 'mov' ? UNSUPPORTED_FILE_HELP.mov : reelFileProblem(file);
    if (problem) {
      setError({ text: problem, notKnown: false });
      return;
    }
    const controller = new AbortController();
    upload.current = controller;
    const state = { kind: 'file' as const, name: file.name };
    void run({ ...state, progress: 0 }, () =>
      uploadReel(clientId, file, missing, {
        signal: controller.signal,
        onProgress: (progress) => setWork({ ...state, progress }),
      })
    );
  }

  const pick = (choice: ReelChoice) =>
    void run({ kind: 'pick', key: choice.key }, () => addReel(clientId, { key: choice.key }));

  const dragging = useFileDrop({
    area,
    enabled: !isFull && work === null,
    paste: false,
    onFiles: ([file]) => file && sendFile(file),
  });

  if (isFull) {
    return (
      <Panel title="Add a reel">
        <p className="text-muted-foreground text-sm">
          That is the most for one client ({REEL_LIMITS.count}). Remove a reel to add another.
        </p>
      </Panel>
    );
  }

  return (
    <Panel title="Add a reel">
      <p className="text-muted-foreground text-sm">
        Adding is free. You see the cost before the AI watches it.
      </p>
      <div className="grid gap-5 md:grid-cols-2">
        <div
          ref={area}
          className={cn(
            'border-border min-w-0 space-y-3 rounded-lg border border-dashed p-4',
            dragging && 'border-primary bg-primary/5'
          )}
        >
          <h3 className="text-sm font-medium">From your phone or computer</h3>
          {missing && (
            <p className="bg-surface-muted flex items-center gap-2 rounded-lg py-1 pl-3 text-xs">
              <span className="min-w-0 flex-1 break-words">
                The file you choose is saved for reel {reelCode(missing)}.
              </span>
              <button
                type="button"
                aria-label="Forget this link"
                disabled={work !== null}
                onClick={() => setMissing(null)}
                className="hover:text-foreground text-muted-foreground flex size-10 shrink-0 items-center justify-center"
              >
                <X aria-hidden className="size-4" />
              </button>
            </p>
          )}
          {isUploading ? (
            <div className="space-y-2">
              <p className="truncate text-sm">{work.name}</p>
              <progress
                value={work.progress}
                max={1}
                aria-label="Upload"
                className="accent-primary h-2 w-full"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-muted-foreground text-xs tabular-nums">
                  {work.progress < 1 ? `${Math.floor(work.progress * 100)}% sent` : 'Checking it…'}
                </span>
                <Button variant="ghost" onClick={() => upload.current?.abort()}>
                  Stop
                </Button>
              </div>
              <p className="text-muted-foreground text-xs">
                The tabs and the other reels are off until the file is up, because leaving stops it.
              </p>
            </div>
          ) : (
            <Button disabled={work !== null} onClick={() => picker.current?.click()}>
              <Upload aria-hidden className="size-4" />
              Choose a video file
            </Button>
          )}
          <input
            ref={picker}
            type="file"
            accept="video/mp4,.mp4"
            aria-label="Video file of a reel"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) sendFile(file);
            }}
          />
          <p className="text-muted-foreground text-xs">
            MP4, up to {REEL_LIMITS.seconds / 60} minutes and {REEL_LIMITS.bytes / (1024 * 1024)}{' '}
            MB. Only your team can see it, and it is deleted after {REEL_LIMITS.keepDays} days.
          </p>
        </div>

        <form
          className="min-w-0 space-y-3 md:py-4"
          onSubmit={(event) => {
            event.preventDefault();
            const link = typed.trim();
            void run({ kind: 'link', key: link }, () => addReel(clientId, { link }));
          }}
        >
          <h3 className="text-sm font-medium">Or paste its Instagram link</h3>
          <div className="flex gap-2">
            <Input
              value={typed}
              type="text"
              inputMode="url"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-label="Link of the reel"
              placeholder="instagram.com/reel/…"
              onChange={(event) => setTyped(event.target.value)}
              className="min-w-0 flex-1 text-base sm:text-sm"
            />
            <Button type="submit" variant="secondary" disabled={work !== null || !typed.trim()}>
              {work?.kind === 'link' ? 'Adding…' : 'Add'}
            </Button>
          </div>
          <p className="text-muted-foreground text-xs">
            Works for your own reels and those of accounts you follow here.
          </p>
        </form>
      </div>

      <Problem>{error?.text}</Problem>
      {error?.notKnown && (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => picker.current?.click()}>
            Choose the video file
          </Button>
          <Button variant="secondary" onClick={onOpenCompetitors}>
            Go to competitors
          </Button>
        </div>
      )}

      <ReelChoices
        choices={overview.choices}
        studies={overview.studies}
        adding={work?.kind === 'pick' ? work.key : null}
        disabled={work !== null}
        isUploading={isUploading}
        onPick={pick}
        onOpen={onOpenStudy}
      />
    </Panel>
  );
}
