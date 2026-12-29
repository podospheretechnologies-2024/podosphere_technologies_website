'use client';

import { Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { MADE_LIMITS } from '../../../config/ai-team';
import { SOCIAL_BASE_PATH } from '../../../config/navigation';
import { useAction } from '../../../hooks/use-ai-team';
import { useLeaveWarning } from '../../../hooks/use-leave-warning';
import { isBusy, keyOwner } from '../../../lib/ai-team.client';
import { versionText } from '../../../lib/research-reels';
import { makeVersion, stopVersion } from '../../../lib/research-reels.client';
import type { ReelOverview, ReelStudyDetail, ReelVersion } from '../../../types/research';
import { Problem, SkippedList, TextField } from '../../ai-team/team-ui';
import { Panel } from '../../growth/growth-ui';
import { ReelDraftDialog } from './reel-draft-dialog';
import { CopyText, CostLine, phoneFieldClass } from './reel-ui';

interface OurVersionProps {
  clientId: string;
  reel: ReelStudyDetail;
  overview: ReelOverview;
  canDraft: boolean;
  onChanged: () => Promise<unknown>;
}

/** A new reel for this client after the same format, with nothing of the original in it. */
export function OurVersion({ clientId, reel, overview, canDraft, onChanged }: OurVersionProps) {
  const [wish, setWish] = useState('');
  const [drafting, setDrafting] = useState(false);
  const { busy, error, run } = useAction<'make' | 'stop'>();
  useLeaveWarning(wish.trim() !== '');
  const job = reel.version?.job ?? null;
  const result = reel.version?.result ?? null;
  const inFile = job?.state === 'NEEDS_ANSWER';
  const working = isBusy(job) || inFile;

  return (
    <Panel title="Our own version" action={result && <CopyText text={versionText(result)} />}>
      <p className="text-muted-foreground text-sm">
        A new reel for this client with the same kind of opening, rhythm and order. Our words, our
        shots and our sound. Nothing of the original is copied.
      </p>
      <div role="status" className="text-sm empty:hidden">
        {job?.state === 'QUEUED' && 'It waits for its turn.'}
        {job?.state === 'RUNNING' && 'The AI is writing it. This takes a minute.'}
      </div>
      {inFile && (
        <div className="space-y-2 text-sm">
          <p>
            It waits in the work file, because this client has no AI key. Download the file on the{' '}
            <Link href={`${SOCIAL_BASE_PATH}/ai-team`} className="text-primary hover:underline">
              AI team page
            </Link>{' '}
            and put the answers back there.
          </p>
          {canDraft && (
            <Button
              variant="secondary"
              disabled={busy !== null}
              onClick={() =>
                void run('stop', async () => {
                  await stopVersion(clientId, reel.id);
                  await onChanged();
                })
              }
            >
              {busy === 'stop' ? 'Taking it out…' : 'Take it out of the work file'}
            </Button>
          )}
        </div>
      )}
      {job?.state === 'FAILED' && <Problem>It did not work. {job.note}</Problem>}
      {job?.state === 'READY' && job.note && (
        <p className="text-warning text-sm break-words">{job.note}</p>
      )}

      {result && <Version version={result} />}
      {result && job?.state === 'READY' && canDraft && (
        <div className="space-y-2">
          {result.draftGroup ? (
            <p className="text-sm">
              A draft of this is on the{' '}
              <Link href={`${SOCIAL_BASE_PATH}/calendar`} className="text-primary hover:underline">
                calendar
              </Link>
              .
            </p>
          ) : (
            <Button onClick={() => setDrafting(true)}>Save as draft</Button>
          )}
        </div>
      )}

      {canDraft && !working && (
        <form
          className="border-border space-y-3 border-t pt-4"
          onSubmit={(event) => {
            event.preventDefault();
            void run('make', async () => {
              await makeVersion(clientId, reel.id, wish);
              setWish('');
              await onChanged();
            });
          }}
        >
          <TextField
            label={result ? 'What should be different?' : 'What should it be about? (optional)'}
            value={wish}
            rows={2}
            maxLength={MADE_LIMITS.wish}
            placeholder={result ? 'Shorter, and film it in the shop' : 'Our new summer collection'}
            onChange={setWish}
            className={phoneFieldClass}
          />
          <Button
            type="submit"
            variant={result ? 'secondary' : 'ai'}
            disabled={busy !== null || (result !== null && !wish.trim())}
          >
            <Sparkles aria-hidden className="size-4" />
            {busy === 'make' ? 'Starting…' : result ? 'Change it' : 'Make our own version'}
          </Button>
          {overview.aiReady ? (
            <CostLine amount={overview.versionUsd} keyOf={keyOwner(overview)} />
          ) : (
            <p className="text-muted-foreground text-xs">
              This client has no AI key, so it goes into the work file. No cost.
            </p>
          )}
        </form>
      )}
      <Problem>{error}</Problem>

      {drafting && job && result && (
        <ReelDraftDialog
          clientId={clientId}
          id={reel.id}
          version={job.updatedAt}
          result={result}
          onMade={onChanged}
          onClose={() => setDrafting(false)}
        />
      )}
    </Panel>
  );
}

function Version({ version }: { version: ReelVersion }) {
  const { title, script, sound, needs, caption, hashtags, leftOut } = version;
  const rows: [string, string][] = [
    ['Opening', script.hook],
    ['Voice', script.voiceover],
    ['End', script.cta],
    ['Sound to look for', sound],
    ['What you need', needs.join(', ')],
    ['Caption', [caption, hashtags.join(' ')].filter(Boolean).join('\n\n')],
  ];
  return (
    <div className="border-border min-w-0 space-y-4 rounded-lg border p-3 text-sm break-words sm:p-4">
      <h3 className="font-semibold">{title}</h3>
      <ol className="space-y-2">
        {script.scenes.map((scene, index) => (
          <li key={index} className="bg-surface-muted rounded-lg p-3">
            <p className="font-medium tabular-nums">
              Scene {index + 1}
              {scene.timecode && `, ${scene.timecode}`}
            </p>
            {scene.visual && <p>{scene.visual}</p>}
            {scene.onScreenText && (
              <p>
                <span className="text-muted-foreground">On screen: </span>“{scene.onScreenText}”
              </p>
            )}
          </li>
        ))}
      </ol>
      <dl className="space-y-3">
        {rows
          .filter(([, text]) => text)
          .map(([label, text]) => (
            <div key={label}>
              <dt className="text-muted-foreground text-xs">{label}</dt>
              <dd className="whitespace-pre-line">{text}</dd>
            </div>
          ))}
      </dl>
      <SkippedList skipped={leftOut} />
      <p className="text-muted-foreground text-xs">
        Written by AI. Check every fact, and fill in what stands in [brackets].
      </p>
    </div>
  );
}
