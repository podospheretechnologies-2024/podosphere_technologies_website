'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Card } from '@/shared/components/ui/card';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { UNASSIGNED_CLIENT_SCOPE } from '@/shared/config/client-scope';
import { useAiMedia } from '../../hooks/use-ai-media';
import { usePostRights } from '../../hooks/use-client-rights';
import { useClientScope } from '../../hooks/use-client-scope';
import { ClipForm } from './clip-form';
import { ConsentsCard } from './consents-card';
import { LimitCard } from './limit-card';
import { RunsList } from './runs-list';
import { VideoBuilder } from './video-builder';
import { VoiceForm } from './voice-form';
import { VoicesCard } from './voices-card';

type Tab = 'voice' | 'clip';

const TABS = [
  { value: 'voice', label: 'Presenter with voice' },
  { value: 'clip', label: 'AI video clip' },
] as const satisfies readonly { value: Tab; label: string }[];

export function AiVideoStudio() {
  const { selectedClientId } = useClientScope();
  const { canDraft } = usePostRights();
  if (selectedClientId === null || selectedClientId === UNASSIGNED_CLIENT_SCOPE) {
    return (
      <Card>
        <p className="text-muted-foreground text-sm">Pick a client at the top to make a video.</p>
      </Card>
    );
  }
  if (!canDraft) {
    return (
      <Card>
        <p className="text-muted-foreground text-sm">
          You need the “Draft posts” right on this client to make videos.
        </p>
      </Card>
    );
  }
  return <ClientStudio key={selectedClientId} clientId={selectedClientId} />;
}

function ClientStudio({ clientId }: { clientId: string }) {
  const { data, error, mutate } = useAiMedia(clientId);
  const [tab, setTab] = useState<Tab>('voice');
  const [voiceJobId, setVoiceJobId] = useState<string | null>(null);
  const [clipJobId, setClipJobId] = useState<string | null>(null);

  if (!data) {
    return (
      <Card>
        <p className={error ? 'text-danger text-sm' : 'text-muted-foreground text-sm'}>
          {error instanceof Error ? error.message : 'Loading…'}
        </p>
      </Card>
    );
  }

  const refresh = () => void mutate();
  const leftUsd = Math.max(0, data.limitUsd - data.spentUsd);
  const on = data.limitUsd > 0;
  const voices = data.consents.filter((consent) => consent.kind === 'voice');
  const ready = (id: string | null) =>
    data.jobs.find((job) => job.id === id && job.status === 'ready' && !job.consentWithdrawn) ??
    null;
  const startedVoice = (id: string) => {
    setVoiceJobId(id);
    refresh();
  };
  const startedClip = (id: string) => {
    setClipJobId(id);
    refresh();
  };

  return (
    <div className="space-y-5">
      {data.payer === null && (
        <Card className="border-warning/40">
          <p className="text-sm">
            This client has no Gemini key, so voice and clips cannot be made yet. An admin adds it
            on the{' '}
            <Link href="/dashboard/social/ai" className="text-primary underline">
              AI assistant page
            </Link>
            . That key then also writes this client’s texts.
          </p>
        </Card>
      )}
      <LimitCard clientId={clientId} data={data} onChanged={refresh} />

      <div className="grid gap-5 xl:grid-cols-2">
        <div className="space-y-5">
          <Card className="space-y-4">
            <div className="space-y-2">
              <h2 className="text-sm font-semibold">1. Make a voice or a clip</h2>
              <SegmentedControl label="What to make" options={TABS} value={tab} onChange={setTab} />
            </div>
            {/* Both stay mounted, so a switch does not empty a half-filled form. */}
            <div hidden={tab !== 'voice'}>
              <VoiceForm
                clientId={clientId}
                canMake={data.payer !== null}
                leftUsd={leftUsd}
                copiedVoices={on ? voices.filter((voice) => voice.status === 'approved') : []}
                onStarted={startedVoice}
              />
            </div>
            <div hidden={tab !== 'clip'}>
              <ClipForm
                clientId={clientId}
                canMake={data.payer !== null}
                leftUsd={leftUsd}
                consents={data.consents.filter(
                  (consent) => consent.kind === 'photo' && consent.status === 'approved'
                )}
                onStarted={startedClip}
              />
            </div>
          </Card>
          <RunsList
            clientId={clientId}
            jobs={data.jobs}
            voiceJobId={voiceJobId}
            clipJobId={clipJobId}
            onPickVoice={setVoiceJobId}
            onPickClip={setClipJobId}
            onChanged={refresh}
          />
        </div>
        <VideoBuilder
          // The presenters to pick from depend on it.
          key={on ? 'on' : 'off'}
          clientId={clientId}
          photoPresenters={on}
          brand={data.brand}
          voiceJob={ready(voiceJobId)}
          clipJob={ready(clipJobId)}
          onClearVoice={() => setVoiceJobId(null)}
          onClearClip={() => setClipJobId(null)}
        />
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        {(on || voices.length > 0) && (
          <VoicesCard
            clientId={clientId}
            voices={voices}
            on={on}
            canApprove={data.canManage}
            onChanged={refresh}
          />
        )}
        <ConsentsCard
          clientId={clientId}
          clientName={data.clientName}
          consents={data.consents.filter((consent) => consent.kind === 'photo')}
          canApprove={data.canManage}
          onChanged={refresh}
        />
      </div>
    </div>
  );
}
