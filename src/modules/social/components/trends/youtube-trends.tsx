'use client';

import { Info } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { YOUTUBE_TOPIC_DAYS, YOUTUBE_TOPIC_MAX_LENGTH } from '../../config/trends';
import { useYouTubeTrends } from '../../hooks/use-trends';
import {
  errorText,
  setYouTubeTopic,
  shortNumber,
  trendDateLabel,
  trendTimeLabel,
} from '../../lib/trends.client';
import type { YouTubeVideoItem, YouTubeVideoList } from '../../types/youtube-trend';
import { ProviderMark } from '../channels/provider-mark';
import { Empty, ErrorLine, Panel } from '../growth/growth-ui';
import { TrendPicture } from './trend-picture';

const WAITING = 'Not read yet. YouTube is read once every morning.';

interface YouTubeTrendsProps {
  clientId: string;
  canDraft: boolean;
}

/** Public videos on YouTube in India. Shown as YouTube gives them, with a link to each. */
export function YouTubeTrends({ clientId, canDraft }: YouTubeTrendsProps) {
  const { data, error, mutate } = useYouTubeTrends(clientId);
  if (!data) {
    return error ? <ErrorLine error={errorText(error)} /> : <Empty>Loading videos…</Empty>;
  }
  if (!data.isReady) {
    return (
      <Panel title="YouTube, India">
        <Empty>
          Not set up yet. An owner or admin can connect a YouTube channel of this workspace, or
          whoever runs the server adds a free Google key (the setting YOUTUBE_API_KEY). Everything
          else on this page works without it.
        </Empty>
      </Panel>
    );
  }
  return (
    <div className="space-y-5">
      <div className="border-border bg-surface text-muted-foreground flex items-start gap-2 rounded-xl border px-4 py-3 text-sm">
        <Info aria-hidden className="text-primary mt-0.5 size-4 shrink-0" />
        <p>
          Public videos on YouTube in India, read once a day. This says nothing about Instagram.
          Videos belong to their channels: watch them for ideas, do not post them.
        </p>
      </div>
      <TopicPanel
        clientId={clientId}
        topic={data.topic}
        list={data.shortVideos}
        canDraft={canDraft}
        onChanged={() => mutate()}
      />
      <Panel title="Popular on YouTube, India">
        <p className="text-muted-foreground text-sm">
          Music, films and games only: since July 2025 YouTube gives apps no other popular list.
        </p>
        <VideoList list={data.popular} empty="YouTube gave no popular videos." />
      </Panel>
      <p className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
        <a
          href="https://www.youtube.com/"
          target="_blank"
          rel="noopener noreferrer"
          aria-label="YouTube"
        >
          <ProviderMark identifier="youtube" name="YouTube" size="sm" />
        </a>
        <span>
          All videos and numbers here come from YouTube.{' '}
          <OutLink href="https://www.youtube.com/t/terms">YouTube Terms of Service</OutLink>,{' '}
          <OutLink href="https://policies.google.com/privacy">Google Privacy Policy</OutLink>.
        </span>
      </p>
    </div>
  );
}

function OutLink({ href, children }: { href: string; children: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-primary hover:underline"
    >
      {children}
    </a>
  );
}

interface TopicPanelProps extends YouTubeTrendsProps {
  topic: string | null;
  list: YouTubeVideoList | null;
  onChanged: () => Promise<unknown>;
}

function TopicPanel({ clientId, topic, list, canDraft, onChanged }: TopicPanelProps) {
  const [value, setValue] = useState(topic ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function save(next: string) {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const answer = await setYouTubeTopic(clientId, next);
      setNote(answer.note);
      setValue(next);
      await onChanged();
    } catch (saveError) {
      setError(errorText(saveError));
    }
    setBusy(false);
  }

  return (
    <Panel title={topic ? `Short videos about “${topic}”` : 'Short videos about a topic'}>
      <p className="text-muted-foreground text-sm">
        Most watched short videos on YouTube of the last {YOUTUBE_TOPIC_DAYS} days, for viewers in
        India. YouTube does not tell apps which ones are Shorts, so the length is shown.
      </p>
      {canDraft && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void save(value);
          }}
        >
          <Input
            value={value}
            onChange={(event) => setValue(event.target.value)}
            maxLength={YOUTUBE_TOPIC_MAX_LENGTH}
            aria-label="Topic"
            placeholder="e.g. silk sarees"
            className="min-w-48 flex-1 sm:max-w-72"
          />
          <Button
            type="submit"
            size="sm"
            disabled={busy || !value.trim() || value.trim() === topic}
          >
            {busy ? 'Reading…' : 'Show videos'}
          </Button>
          {topic && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save('')}>
              Remove topic
            </Button>
          )}
        </form>
      )}
      <ErrorLine error={error} />
      {note && (
        <p role="status" className="text-warning text-sm">
          {note}
        </p>
      )}
      {topic ? (
        <VideoList list={list} empty="YouTube found no short video about this lately." />
      ) : (
        <Empty>Type what this client’s customers look for, in a few words.</Empty>
      )}
    </Panel>
  );
}

function VideoList({ list, empty }: { list: YouTubeVideoList | null; empty: string }) {
  if (!list) return <Empty>{WAITING}</Empty>;
  return (
    <>
      {list.note && <p className="text-warning text-sm">The last read failed. {list.note}</p>}
      {list.videos.length === 0 && !list.note && <Empty>{empty}</Empty>}
      {list.videos.length > 0 && (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {list.videos.map((video) => (
            <VideoCard key={video.id} video={video} />
          ))}
        </ul>
      )}
      {list.readAt && (
        <p className="text-muted-foreground text-xs">
          YouTube, India. Read {trendTimeLabel(list.readAt)}
        </p>
      )}
    </>
  );
}

/** 75 -> "1:15" */
function lengthLabel(seconds: number): string {
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  const [first, ...rest] = parts[0] > 0 ? parts : parts.slice(1);
  return [first, ...rest.map((part) => String(part).padStart(2, '0'))].join(':');
}

function VideoCard({ video }: { video: YouTubeVideoItem }) {
  return (
    <li className="min-w-0">
      <a href={video.link} target="_blank" rel="noopener noreferrer" className="group block">
        <span className="relative block">
          <TrendPicture url={video.thumbnailUrl} className="aspect-video w-full" />
          {video.seconds !== null && (
            <span className="absolute right-1 bottom-1 rounded bg-black/80 px-1 text-xs text-white">
              {lengthLabel(video.seconds)}
            </span>
          )}
        </span>
        <span className="mt-1.5 line-clamp-2 block text-sm font-medium break-words group-hover:underline">
          {video.title}
        </span>
        <span className="sr-only"> (opens YouTube in a new tab)</span>
      </a>
      <p className="text-muted-foreground text-xs break-words">
        {video.channel}
        <span className="block">
          {video.views !== null && `${shortNumber(video.views)} views · `}
          {trendDateLabel(video.publishedAt)}
        </span>
      </p>
    </li>
  );
}
