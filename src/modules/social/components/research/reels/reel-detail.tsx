'use client';

import { ArrowLeft, ExternalLink, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button';
import { SOCIAL_BASE_PATH } from '../../../config/navigation';
import { useAction } from '../../../hooks/use-ai-team';
import { mayLeave } from '../../../hooks/use-leave-warning';
import { useReel } from '../../../hooks/use-research-reels';
import { errorText, isBusy, keyOwner } from '../../../lib/ai-team.client';
import { breakdownText, lengthLabel } from '../../../lib/research-reels';
import { removeReel, reelVideoUrl, takeApart } from '../../../lib/research-reels.client';
import type { ReelBreakdown, ReelOverview, ReelStudyDetail } from '../../../types/research';
import { ConfirmDialog, Problem } from '../../ai-team/team-ui';
import { Empty, Panel, Pill } from '../../growth/growth-ui';
import { OurVersion } from './our-version';
import { CopyText, CostLine, dayLabel, numbersLine, secondsLabel } from './reel-ui';
import { ReelPlayer, ShotView } from './shot-view';

interface ReelDetailProps {
  clientId: string;
  id: string;
  overview: ReelOverview;
  canDraft: boolean;
  /** The list has to be read again. */
  onChanged: () => Promise<unknown>;
  onClose: () => void;
}

export function ReelDetail({
  clientId,
  id,
  overview,
  canDraft,
  onChanged,
  onClose,
}: ReelDetailProps) {
  const top = useRef<HTMLDivElement>(null);
  const { data, error, mutate } = useReel(clientId, id);
  const [asking, setAsking] = useState(false);
  const refresh = () => Promise.all([mutate(), onChanged()]);

  useEffect(() => {
    top.current?.focus({ preventScroll: true });
    top.current?.scrollIntoView({ block: 'nearest' });
  }, []);

  return (
    <div
      ref={top}
      role="region"
      aria-label="Reel"
      tabIndex={-1}
      className="scroll-mt-4 space-y-5 outline-none"
    >
      <Button variant="ghost" onClick={() => mayLeave() && onClose()} className="-ml-2">
        <ArrowLeft aria-hidden className="size-4" />
        All reels
      </Button>
      {error && <Problem>{errorText(error)}</Problem>}
      {!data && !error && <Empty>Loading the reel…</Empty>}
      {data && (
        <>
          <About reel={data} />
          <Apart
            clientId={clientId}
            reel={data}
            overview={overview}
            canDraft={canDraft}
            onChanged={refresh}
          />
          {data.breakdown && (
            <OurVersion
              clientId={clientId}
              reel={data}
              overview={overview}
              canDraft={canDraft}
              onChanged={refresh}
            />
          )}
          {canDraft && (
            <Button variant="danger-ghost" onClick={() => setAsking(true)}>
              Remove this reel
            </Button>
          )}
        </>
      )}
      {asking && data && (
        <ConfirmDialog
          title="Remove this reel?"
          confirmLabel="Remove"
          busyLabel="Removing…"
          onConfirm={async () => {
            await removeReel(clientId, id);
            await onChanged();
            onClose();
          }}
          onClose={() => setAsking(false)}
        >
          <p>
            The video, what was found and our own version are deleted. Drafts on the calendar stay.
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}

function About({ reel }: { reel: ReelStudyDetail }) {
  const numbers = reel.numbers && numbersLine(reel.numbers);
  return (
    <div className="min-w-0 space-y-1 text-sm">
      <h2 className="text-lg font-semibold break-words">{reel.title}</h2>
      <p className="text-muted-foreground">
        {[reel.handle, secondsLabel(reel.seconds), numbers].filter(Boolean).join(' · ')}
      </p>
      {reel.link && (
        <a
          href={reel.link}
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary inline-flex min-h-10 items-center gap-1 hover:underline"
        >
          Open it on Instagram
          <ExternalLink aria-hidden className="size-3.5" />
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      )}
      <p className="text-muted-foreground text-xs">
        {reel.videoUntil
          ? `Only your team sees this video. It is deleted on ${dayLabel(reel.videoUntil)}.`
          : 'The video was deleted. What was found in it stays here.'}
      </p>
    </div>
  );
}

/** The breakdown, or the button that starts it. */
function Apart({
  clientId,
  reel,
  overview,
  canDraft,
  onChanged,
}: Omit<ReelDetailProps, 'id' | 'onClose'> & { reel: ReelStudyDetail }) {
  const { busy, error, run } = useAction<'start'>();
  const { job, breakdown } = reel;
  const videoUrl = reel.videoUntil ? reelVideoUrl(clientId, reel.id) : null;
  const failed = job?.state === 'FAILED';

  if (breakdown) {
    return <Breakdown reel={reel} breakdown={breakdown} videoUrl={videoUrl} />;
  }
  return (
    <Panel title="Shot by shot">
      <div className={videoUrl ? 'grid gap-4 md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]' : ''}>
        {videoUrl && (
          <div className="min-w-0 space-y-2">
            <ReelPlayer url={videoUrl} />
          </div>
        )}
        <div className="min-w-0 space-y-3 text-sm">
          {isBusy(job) ? (
            <p role="status">
              {job?.state === 'QUEUED'
                ? 'It waits for its turn.'
                : 'The AI watches and listens. This takes one to three minutes. You can leave this page.'}
            </p>
          ) : (
            <>
              {failed && <Problem>It did not work. {job.note}</Problem>}
              <p>
                The AI watches and listens to the reel. You get every shot with its time, what is
                seen, said and written, the sound, and why it probably works.
              </p>
              {!videoUrl ? (
                <p>Add the reel again to take it apart.</p>
              ) : !overview.canWatch ? (
                <p>
                  This needs a Gemini key, because only Gemini can watch a video.{' '}
                  <Link href={`${SOCIAL_BASE_PATH}/ai`} className="text-primary hover:underline">
                    Add one on the AI assistant page
                  </Link>
                  .
                </p>
              ) : (
                canDraft && (
                  <div className="space-y-2">
                    <Button
                      variant="ai"
                      disabled={busy !== null}
                      onClick={() =>
                        void run('start', async () => {
                          await takeApart(clientId, reel.id);
                          await onChanged();
                        })
                      }
                    >
                      <Sparkles aria-hidden className="size-4" />
                      {busy ? 'Starting…' : failed ? 'Try again' : 'Take it apart'}
                    </Button>
                    <CostLine
                      amount={reel.usd}
                      keyOf={keyOwner({ clientKey: overview.watchKeyIsClients })}
                    />
                  </div>
                )
              )}
            </>
          )}
          <Problem>{error}</Problem>
        </div>
      </div>
    </Panel>
  );
}

function Breakdown({
  reel,
  breakdown,
  videoUrl,
}: {
  reel: ReelStudyDetail;
  breakdown: ReelBreakdown;
  videoUrl: string | null;
}) {
  const { hook, shots, audio, pace, callToAction, whyItWorks, language } = breakdown;
  const isPart = reel.seconds !== null && reel.seconds - breakdown.seconds > 1.5;
  return (
    <>
      <Panel title="Shot by shot" action={<CopyText text={breakdownText(reel.title, breakdown)} />}>
        {breakdown.summary && <p className="text-sm break-words">{breakdown.summary}</p>}
        <p className="text-muted-foreground text-xs">
          {shots.length === 1
            ? 'One shot without a cut.'
            : `${shots.length} shots, about ${pace.averageSeconds} seconds each.`}{' '}
          Written by AI from the video. Times can be off by a second.
          {isPart && ` It covers the first ${lengthLabel(breakdown.seconds)} only.`}
        </p>
        <ShotView videoUrl={videoUrl} shots={shots} />
      </Panel>
      <div className="grid gap-5 md:grid-cols-2">
        <Panel title="Opening and sound">
          <Facts
            rows={[
              ['Opening', hook.what],
              ['Language', language],
              ['Voice', audio.voice],
              ['Music', audio.music],
              ['Other sounds', audio.effects],
              ['Call to action', callToAction],
            ]}
          />
        </Panel>
        <Panel title="Why it probably works" action={<Pill tone="warn">A guess of the AI</Pill>}>
          <ul className="list-disc space-y-1.5 pl-5 text-sm break-words">
            {[hook.why, ...whyItWorks].filter(Boolean).map((why, index) => (
              <li key={index}>{why}</li>
            ))}
          </ul>
        </Panel>
      </div>
    </>
  );
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  const filled = rows.filter(([, text]) => text);
  if (filled.length === 0) return <Empty>Nothing was heard.</Empty>;
  return (
    <dl className="space-y-2 text-sm">
      {filled.map(([label, text]) => (
        <div key={label} className="min-w-0">
          <dt className="text-muted-foreground text-xs">{label}</dt>
          <dd className="break-words">{text}</dd>
        </div>
      ))}
    </dl>
  );
}
