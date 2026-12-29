'use client';

import { Button } from '@/shared/components/ui/button';
import { aiMediaUrl } from '../../lib/ai-media.client';
import type { AiConsentItem } from '../../types/ai-media';

const STATUS_LABEL: Record<AiConsentItem['status'], string> = {
  waiting: 'Waiting for an admin',
  approved: 'Approved',
  withdrawn: 'Withdrawn',
};

/** One person’s recorded yes: listen, approve, take it back. */
export function ConsentRow({
  clientId,
  consent,
  canApprove,
  busy,
  onChange,
}: {
  clientId: string;
  consent: AiConsentItem;
  canApprove: boolean;
  busy: boolean;
  onChange: (action: 'approve' | 'withdraw') => void;
}) {
  const voice = consent.kind === 'voice';
  const recording = aiMediaUrl(clientId, `/consents/${consent.id}/recording`);
  return (
    <div className="border-border space-y-2 rounded-lg border p-3">
      <p className="text-sm font-medium break-words">
        {consent.personName}{' '}
        <span className="text-muted-foreground font-normal">{STATUS_LABEL[consent.status]}</span>
      </p>
      <p className="text-muted-foreground text-xs break-words">{consent.purpose}</p>
      {consent.hasRecording &&
        (voice ? (
          <audio controls preload="none" src={recording} className="w-full" />
        ) : (
          <video controls preload="none" src={recording} className="h-28 rounded-lg bg-black" />
        ))}
      {voice && canApprove && consent.status === 'waiting' && (
        <p className="text-xs">
          Approve only when you hear the name {consent.personName} and the code{' '}
          <strong>{consent.spokenCode}</strong>, and you know that it is this person.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {canApprove && consent.status === 'waiting' && (
          <Button size="sm" disabled={busy} onClick={() => onChange('approve')}>
            I listened, approve
          </Button>
        )}
        {(consent.status !== 'withdrawn' || (voice && consent.hasRecording)) && (
          <Button
            size="sm"
            variant="danger-ghost"
            disabled={busy}
            onClick={() => onChange('withdraw')}
          >
            {voice ? 'Withdraw and delete' : 'Withdraw'}
          </Button>
        )}
      </div>
      {consent.status === 'withdrawn' && !(voice && consent.hasRecording) && (
        <p className="text-warning text-xs">
          {voice
            ? 'The recording and every voice made from it are deleted. Finished videos are not: delete them in the media library and take down posts that use them.'
            : 'No new video can use this person. Also take down posts that already show them.'}
        </p>
      )}
    </div>
  );
}
