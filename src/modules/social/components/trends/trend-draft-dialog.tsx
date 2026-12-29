'use client';

import dayjs from 'dayjs';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input, inputClass } from '@/shared/components/ui/input';
import { Modal } from '@/shared/components/ui/modal';
import { cn } from '@/shared/lib/cn';
import { SOCIAL_BASE_PATH } from '../../config/navigation';
import { POST_CONTENT_MAX_LENGTH } from '../../config/posts';
import { AUDIO_REMINDER } from '../../config/trends';
import { useChannels } from '../../hooks/use-channels';
import { revalidatePosts } from '../../lib/posts.client';
import { errorText, makeTrendDraft } from '../../lib/trends.client';
import type { TrendIdea, TrendItem } from '../../types/trend';
import { ErrorLine } from '../growth/growth-ui';
import { ChannelSelector } from '../posts/composer/channel-selector';

const DEFAULT_HOUR = 11;

interface TrendDraftDialogProps {
  open: boolean;
  clientId: string;
  source: {
    item: Pick<TrendItem, 'id' | 'title' | 'kind'>;
    idea: TrendIdea | null;
    /** What is in the caption at first when there is no idea. */
    startText?: string;
    /** Shown above the form. */
    note?: ReactNode;
  } | null;
  onClose: () => void;
  onMade: () => void;
}

/** Saves a draft for the team's own review. Nothing is scheduled or sent from here. */
export function TrendDraftDialog({
  open,
  clientId,
  source,
  onClose,
  onMade,
}: TrendDraftDialogProps) {
  const { data } = useChannels();
  const [content, setContent] = useState(source?.idea?.caption ?? source?.startText ?? '');
  const [channelIds, setChannelIds] = useState<string[]>([]);
  const [date, setDate] = useState(() =>
    dayjs().add(1, 'day').hour(DEFAULT_HOUR).minute(0).format('YYYY-MM-DDTHH:mm')
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [madeFor, setMadeFor] = useState<string | null>(null);

  function toggle(id: string) {
    setChannelIds((ids) => (ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]));
  }

  async function submit() {
    if (!source) return;
    setSaving(true);
    setError(null);
    try {
      await makeTrendDraft(clientId, {
        itemId: source.item.id,
        ideaId: source.idea?.id ?? null,
        content,
        integrationIds: channelIds,
        date: dayjs(date).toISOString(),
      });
      setMadeFor(dayjs(date).format('YYYY-MM-DD'));
      onMade();
      void revalidatePosts();
    } catch (saveError) {
      setError(errorText(saveError));
    }
    setSaving(false);
  }

  return (
    <Modal
      open={open}
      size="lg"
      title={source?.idea ? 'Make draft' : 'Write a post'}
      description={source ? `From: ${source.item.title.slice(0, 120)}` : undefined}
      onClose={onClose}
    >
      {madeFor ? (
        <div className="space-y-4">
          <p role="status" className="text-sm">
            The draft is in the calendar and waits for your team&apos;s review. It is not scheduled
            and the client does not see it yet.
          </p>
          <div className="flex justify-end gap-2">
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
            void submit();
          }}
        >
          {source?.note}
          <label className="block space-y-1.5 text-sm font-medium">
            <span>Caption</span>
            <textarea
              value={content}
              onChange={(event) => setContent(event.target.value)}
              maxLength={POST_CONTENT_MAX_LENGTH}
              rows={8}
              className={cn(inputClass, 'h-auto resize-y py-2 font-normal')}
            />
            <span className="text-muted-foreground block text-xs font-normal">
              Take the topic, not another account&apos;s words or pictures. Images and video are
              added in the calendar.
            </span>
          </label>
          {source?.item.kind === 'AUDIO' && (
            <p className="text-warning text-xs">{AUDIO_REMINDER}</p>
          )}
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
              className="sm:w-64"
              required
            />
          </label>
          <ErrorLine error={error} />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={saving || !content.trim() || channelIds.length === 0 || !date}
            >
              {saving ? 'Saving…' : 'Save draft'}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
