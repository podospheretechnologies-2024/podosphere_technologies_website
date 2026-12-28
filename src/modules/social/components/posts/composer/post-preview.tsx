'use client';

import { BadgeCheck, Globe, Info } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cn } from '@/shared/lib/cn';
import type { ChannelItem } from '../../../types/integration';
import { ChannelAvatar } from '../../channels/channel-avatar';
import { ProviderMark } from '../../channels/provider-mark';
import {
  ChannelPostFrame,
  hasPostFrame,
  mediaFormat,
  MentionText,
  PreviewMedia,
} from '../post-frames';
import type { OptionsByChannel } from './channel-options';
import type { ThreadItemDraft } from './thread-item-editor';

const GLOBAL_EDIT_INFO =
  'Global Edit means this post uses one shared caption and media for every channel shown in this row. Those channels stay selected together by default. You can click a channel to remove it from this post, or click Global Edit again to select all of them. Global Edit stays highlighted only when every channel in this row is selected.';

interface PostPreviewProps {
  channels: ChannelItem[];
  selectedIds: string[];
  items: ThreadItemDraft[];
  /** The extra fields by channel, for what they change about how the post looks. */
  options?: OptionsByChannel;
  onSelectedIdsChange?: (ids: string[]) => void;
}

export function PostPreview({
  channels,
  selectedIds,
  items,
  options,
  onSelectedIdsChange,
}: PostPreviewProps) {
  const selected = channels.filter((channel) => selectedIds.includes(channel.id));
  const main = items[0];
  const comments = items.slice(1);
  const hasMedia = (main?.media.length ?? 0) > 0;

  // Channels available in this preview row = the ones you already picked (e.g. podocrm IG + FB).
  // Kept even if you temporarily deselect one so you can turn it back on.
  const [barIds, setBarIds] = useState<string[]>([]);
  const [focusId, setFocusId] = useState<string>('');
  const [infoOpen, setInfoOpen] = useState(false);
  const prevHasMedia = useRef(false);

  useEffect(() => {
    if (!hasMedia) {
      setBarIds([]);
      prevHasMedia.current = false;
      return;
    }

    if (!prevHasMedia.current) {
      // Media just added: lock the row to currently selected channels (not every connected account).
      setBarIds(selectedIds);
      setFocusId(selectedIds.length > 1 ? 'global' : (selectedIds[0] ?? ''));
      prevHasMedia.current = true;
      return;
    }

    // If more channels are picked on the left later, add them to this row.
    setBarIds((current) => {
      let changed = false;
      const next = [...current];
      for (const id of selectedIds) {
        if (!next.includes(id)) {
          next.push(id);
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [hasMedia, selectedIds]);

  const barChannels = channels.filter((channel) => barIds.includes(channel.id));
  const allSelected =
    barChannels.length > 0 && barChannels.every((channel) => selectedIds.includes(channel.id));
  const showPreviewBar = hasMedia && barChannels.length > 0;

  useEffect(() => {
    if (selected.length === 0) {
      setFocusId('');
      return;
    }
    if (allSelected && barChannels.length > 1) {
      setFocusId('global');
      return;
    }
    if (focusId === 'global' || !selected.some((channel) => channel.id === focusId)) {
      setFocusId(selected[0].id);
    }
  }, [selected, allSelected, barChannels.length, focusId]);

  const previewChannel =
    focusId === 'global'
      ? selected[0]
      : (selected.find((channel) => channel.id === focusId) ?? selected[0]);
  const showGlobal = selected.length > 1 && allSelected && focusId === 'global';
  const format = mediaFormat(main?.media ?? []);
  // Story / Reel must use the platform frame preview even in Global Edit.
  const useFormatPreview =
    Boolean(previewChannel) && (format === 'story' || format === 'reel' || !showGlobal);

  function selectAllInBar() {
    if (!onSelectedIdsChange || barIds.length === 0) {
      setFocusId(barIds.length > 1 ? 'global' : (barIds[0] ?? ''));
      return;
    }
    // Keep any other selected ids outside this bar, and turn every bar channel on.
    const outside = selectedIds.filter((id) => !barIds.includes(id));
    onSelectedIdsChange([...outside, ...barIds]);
    setFocusId(barIds.length > 1 ? 'global' : barIds[0]);
  }

  function togglePreviewChannel(id: string) {
    if (!onSelectedIdsChange) {
      setFocusId(id);
      return;
    }
    const next = selectedIds.includes(id)
      ? selectedIds.filter((entry) => entry !== id)
      : [...selectedIds, id];
    onSelectedIdsChange(next);

    const nextInBar = barIds.filter((entry) => next.includes(entry));
    if (nextInBar.length === 0) {
      setFocusId('');
    } else if (nextInBar.length === barIds.length && barIds.length > 1) {
      setFocusId('global');
    } else if (next.includes(id)) {
      setFocusId(id);
    } else {
      setFocusId(nextInBar[0]);
    }
  }

  if (!previewChannel) {
    return (
      <div className="flex h-full min-h-72 flex-col">
        <h3 className="mb-4 text-lg font-semibold">Post Preview</h3>
        {showPreviewBar && (
          <PreviewChannelBar
            channels={barChannels}
            selectedIds={selectedIds}
            allSelected={allSelected}
            infoOpen={infoOpen}
            onToggleInfo={() => setInfoOpen((open) => !open)}
            onSelectAll={selectAllInBar}
            onToggleChannel={togglePreviewChannel}
          />
        )}
        <div className="border-border bg-surface-muted/40 text-muted-foreground flex flex-1 items-center justify-center rounded-xl border border-dashed p-6 text-center text-sm">
          Select a channel to preview your post
        </div>
      </div>
    );
  }

  if (!main?.content.trim() && main.media.length === 0) {
    return (
      <div className="flex h-full min-h-72 flex-col">
        <h3 className="mb-4 text-lg font-semibold">Post Preview</h3>
        <div className="border-border bg-surface-muted/40 text-muted-foreground flex flex-1 items-center justify-center rounded-xl border border-dashed p-6 text-center text-sm">
          Start writing your post
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="mb-3 flex shrink-0 items-center justify-between gap-2">
        <h3 className="text-lg font-semibold">Post Preview</h3>
        {main.media.length > 0 && (
          <span className="text-muted-foreground border-border rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide uppercase">
            {format}
          </span>
        )}
      </div>

      {showPreviewBar && (
        <PreviewChannelBar
          channels={barChannels}
          selectedIds={selectedIds}
          allSelected={allSelected}
          infoOpen={infoOpen}
          onToggleInfo={() => setInfoOpen((open) => !open)}
          onSelectAll={selectAllInBar}
          onToggleChannel={togglePreviewChannel}
        />
      )}

      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        {!useFormatPreview ? (
          <GlobalEditPreview channel={previewChannel} items={items} />
        ) : hasPostFrame(previewChannel.providerIdentifier) ? (
          <ChannelPostFrame
            key={`${previewChannel.providerIdentifier}-${format}-${main.media[0]?.id ?? 'none'}`}
            channel={previewChannel}
            main={main}
            comments={comments}
            options={options?.[previewChannel.id]}
          />
        ) : (
          <GlobalEditPreview channel={previewChannel} items={items} />
        )}
      </div>

      {selected.length > 1 && (
        <p className="text-muted-foreground mt-3 shrink-0 text-xs">
          Will publish to all {selected.length} selected channels.
        </p>
      )}
    </div>
  );
}

function PreviewChannelBar({
  channels,
  selectedIds,
  allSelected,
  infoOpen,
  onToggleInfo,
  onSelectAll,
  onToggleChannel,
}: {
  channels: ChannelItem[];
  selectedIds: string[];
  allSelected: boolean;
  infoOpen: boolean;
  onToggleInfo: () => void;
  onSelectAll: () => void;
  onToggleChannel: (id: string) => void;
}) {
  return (
    <div className="mb-3 space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
          {channels.map((channel) => {
            const isOn = selectedIds.includes(channel.id);
            return (
              <button
                key={channel.id}
                type="button"
                onClick={() => onToggleChannel(channel.id)}
                aria-pressed={isOn}
                className={cn(
                  'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition',
                  isOn
                    ? 'border-primary bg-primary/15 text-foreground'
                    : 'border-border text-muted-foreground hover:bg-surface-muted'
                )}
              >
                <ProviderMark
                  identifier={channel.providerIdentifier}
                  name={channel.providerName}
                  size="sm"
                  className="size-3.5"
                />
                <span className="max-w-28 truncate">{channel.name}</span>
              </button>
            );
          })}
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onSelectAll}
            aria-pressed={allSelected}
            className={cn(
              'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition',
              allSelected
                ? 'border-primary bg-primary/15 text-foreground'
                : 'border-border text-muted-foreground hover:bg-surface-muted'
            )}
          >
            <Globe className="size-3.5" />
            Global Edit
          </button>
          <button
            type="button"
            onClick={onToggleInfo}
            aria-expanded={infoOpen}
            aria-label="What is Global Edit?"
            className={cn(
              'inline-flex size-7 items-center justify-center rounded-full transition',
              infoOpen
                ? 'bg-primary/15 text-primary'
                : 'text-muted-foreground hover:text-foreground hover:bg-surface-muted'
            )}
          >
            <Info className="size-3.5" />
          </button>
        </div>
      </div>

      {infoOpen && (
        <p className="border-border bg-surface-muted/40 text-muted-foreground rounded-lg border px-3 py-2 text-xs leading-relaxed">
          {GLOBAL_EDIT_INFO}
        </p>
      )}
    </div>
  );
}

function GlobalEditPreview({ channel, items }: { channel: ChannelItem; items: ThreadItemDraft[] }) {
  return (
    <ul className="relative space-y-0">
      {items.map((item, index) => {
        const isLast = index === items.length - 1;
        return (
          <li key={item.key} className="relative flex gap-3 pb-6">
            {!isLast && (
              <span aria-hidden className="bg-border absolute top-10 bottom-0 left-[15px] w-px" />
            )}
            <div className="bg-surface-muted relative z-10 flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full">
              {channel.picture ? (
                <ChannelAvatar name={channel.name} picture={channel.picture} size="sm" />
              ) : (
                <span className="bg-muted text-muted-foreground size-full rounded-full" />
              )}
            </div>
            <div className="min-w-0 flex-1 pt-0.5">
              <div className="mb-1 flex items-center gap-1.5">
                <span className="text-sm font-semibold">Global Edit</span>
                <BadgeCheck className="size-4 fill-[#0a66c2] text-white" />
              </div>
              <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">
                {item.content.trim() ? (
                  <MentionText text={item.content} />
                ) : (
                  <span className="text-muted-foreground italic">Empty</span>
                )}
              </p>
              {item.media.length > 0 && (
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {item.media.map((media) => (
                    <PreviewMedia key={media.id} media={media} />
                  ))}
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
