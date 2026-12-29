'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { SOCIAL_BASE_PATH } from '../../config/navigation';
import { useReels } from '../../hooks/use-research-reels';
import { errorText } from '../../lib/ai-team.client';
import { Problem } from '../ai-team/team-ui';
import { Empty } from '../growth/growth-ui';
import type { ResearchTabProps } from './research-page';
import { AddReel } from './reels/add-reel';
import { ReelDetail } from './reels/reel-detail';
import { ReelList } from './reels/reel-list';

const TAB_URL = `${SOCIAL_BASE_PATH}/research?tab=reels`;

/** Reels taken apart shot by shot. One is open at a time, named in the address, so Back closes it. */
export function ReelsTab({ clientId, canDraft, onOpen, onUploading }: ResearchTabProps) {
  const router = useRouter();
  const openId = useSearchParams().get('reel');
  const { data, error, mutate } = useReels(clientId);
  const [isUploading, setIsUploading] = useState(false);
  const open = (id: string) => router.push(`${TAB_URL}&reel=${encodeURIComponent(id)}`);
  const close = () => router.push(TAB_URL);

  if (!data) {
    return error ? (
      <div className="flex flex-wrap items-center gap-3">
        <Problem>{errorText(error)}</Problem>
        <Button variant="secondary" onClick={() => void mutate()}>
          Try again
        </Button>
      </div>
    ) : (
      <Empty>Loading the reels…</Empty>
    );
  }

  // The address can still name a reel of another client, or one that was removed.
  if (openId && data.studies.some(({ id }) => id === openId)) {
    return (
      <ReelDetail
        key={openId}
        clientId={clientId}
        id={openId}
        overview={data}
        canDraft={canDraft}
        onChanged={() => mutate()}
        onClose={close}
      />
    );
  }

  return (
    <div className="space-y-5">
      {error && <Problem>Could not load the newest state. {errorText(error)}</Problem>}
      {canDraft && (
        <AddReel
          clientId={clientId}
          overview={data}
          onAdded={() => mutate()}
          onUploading={(now) => {
            setIsUploading(now);
            onUploading?.(now);
          }}
          onOpenStudy={open}
          onOpenCompetitors={() => onOpen('competitors')}
        />
      )}
      <ReelList studies={data.studies} disabled={isUploading} onOpen={open} />
    </div>
  );
}
