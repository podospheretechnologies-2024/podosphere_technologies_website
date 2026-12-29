'use client';

import dayjs from 'dayjs';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input, inputClass } from '@/shared/components/ui/input';
import { Modal } from '@/shared/components/ui/modal';
import { cn } from '@/shared/lib/cn';
import { SOCIAL_BASE_PATH } from '../../../config/navigation';
import { POST_CONTENT_MAX_LENGTH } from '../../../config/posts';
import { useAction } from '../../../hooks/use-ai-team';
import { useChannels } from '../../../hooks/use-channels';
import { revalidatePosts } from '../../../lib/posts.client';
import { draftVersion } from '../../../lib/research-reels.client';
import type { ReelVersion } from '../../../types/research';
import { Problem } from '../../ai-team/team-ui';
import { ChannelSelector } from '../../posts/composer/channel-selector';

const DEFAULT_HOUR = 11;

interface ReelDraftDialogProps {
  clientId: string;
  id: string;
  /** The version on screen, so that nobody saves what they did not see. */
  version: string;
  result: ReelVersion;
  onMade: () => Promise<unknown>;
  onClose: () => void;
}

/** Saves a draft for the team's own review, with the script as notes. Nothing is scheduled. */
export function ReelDraftDialog({
  clientId,
  id,
  version,
  result,
  onMade,
  onClose,
}: ReelDraftDialogProps) {
  const { data } = useChannels();
  const [content, setContent] = useState(
    [result.caption, result.hashtags.join(' ')].filter(Boolean).join('\n\n')
  );
  const [channelIds, setChannelIds] = useState<string[]>([]);
  const [date, setDate] = useState(() =>
    dayjs().add(1, 'day').hour(DEFAULT_HOUR).minute(0).format('YYYY-MM-DDTHH:mm')
  );
  const [madeFor, setMadeFor] = useState<string | null>(null);
  const { busy, error, run } = useAction<'save'>();

  const toggle = (channel: string) =>
    setChannelIds((ids) =>
      ids.includes(channel) ? ids.filter((item) => item !== channel) : [...ids, channel]
    );

  function save() {
    void run('save', async () => {
      const day = dayjs(date);
      await draftVersion(clientId, id, {
        version,
        content,
        integrationIds: channelIds,
        date: day.toISOString(),
      });
      setMadeFor(day.format('YYYY-MM-DD'));
      void revalidatePosts();
      await onMade();
    });
  }

  return (
    <Modal open size="lg" title="Save as draft" description={result.title} onClose={onClose}>
      {madeFor ? (
        <div className="space-y-4">
          <p role="status" className="text-sm">
            The draft is on the calendar with the script in its notes. It waits for your team. It is
            not scheduled, and the client does not see it yet.
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Close
            </Button>
            <Link
              href={`${SOCIAL_BASE_PATH}/calendar?day=${madeFor}`}
              className="bg-primary text-primary-foreground inline-flex h-10 items-center rounded-lg px-4 text-sm font-medium hover:opacity-90"
            >
              Open the calendar
            </Link>
          </div>
        </div>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <label className="block space-y-1.5 text-sm font-medium">
            <span>Caption</span>
            <textarea
              value={content}
              onChange={(event) => setContent(event.target.value)}
              maxLength={POST_CONTENT_MAX_LENGTH}
              rows={7}
              className={cn(inputClass, 'h-auto resize-y py-2 text-base font-normal sm:text-sm')}
            />
            <span className="text-muted-foreground block text-xs font-normal">
              The script goes into the notes for whoever films it. Add the video on the calendar.
            </span>
          </label>
          <div className="space-y-2">
            <p className="text-sm font-medium">Channels</p>
            {data && data.channels.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                Connect a channel of this client first.
              </p>
            ) : (
              <ChannelSelector
                channels={data?.channels ?? []}
                selectedIds={channelIds}
                onToggle={toggle}
              />
            )}
          </div>
          <label className="block space-y-1.5 text-sm font-medium">
            <span className="block">Planned for</span>
            <Input
              type="datetime-local"
              value={date}
              onChange={(event) => setDate(event.target.value)}
              className="text-base sm:w-64 sm:text-sm"
              required
            />
          </label>
          <Problem>{error}</Problem>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={onClose} disabled={busy !== null}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                busy !== null ||
                !content.trim() ||
                channelIds.length === 0 ||
                !dayjs(date).isValid()
              }
            >
              {busy ? 'Saving…' : 'Save draft'}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
