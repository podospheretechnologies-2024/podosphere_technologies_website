'use client';

import dayjs from 'dayjs';
import { Download, RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { EmptyState } from '@/shared/components/ui/empty-state';
import { Input } from '@/shared/components/ui/input';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { cn } from '@/shared/lib/cn';
import { apiFetch } from '@/shared/lib/fetcher';
import {
  ANALYTICS_DEFAULT_RANGE,
  ANALYTICS_MAX_RANGE_DAYS,
  ANALYTICS_RANGE_OPTIONS,
  type AnalyticsRange,
} from '../../config/analytics';
import { useAnalytics } from '../../hooks/use-analytics';
import { useChannelFilter } from '../../hooks/use-channel-filter';
import { downloadAnalyticsReport } from '../../lib/analytics-download';
import { filterSummary } from '../../lib/analytics-filter';
import type { AnalyticsActivity } from '../../types/analytics';
import { ActivityChart } from './activity-chart';
import { AnalyticsChannelPicker } from './analytics-channel-picker';
import { BestTimesHeatmap } from './best-times-heatmap';
import { ChannelBreakdown } from './channel-breakdown';
import { PostPerformance } from './post-performance';
import { PostTimeline } from './post-timeline';
import { useWorkspaceRole } from '../shell/workspace-role-context';

interface SparklineCardProps {
  label: string;
  value: string | number;
  /** Daily values. Leave out when only the current count is known. */
  series?: number[];
  accent?: 'primary' | 'success' | 'danger' | 'muted';
}

function SparklineCard({ label, value, series, accent = 'primary' }: SparklineCardProps) {
  return (
    <div className="border-border bg-surface flex flex-col gap-3 rounded-xl border p-4">
      <p className="text-muted-foreground text-xs font-medium">{label}</p>
      {series ? (
        <Sparkline label={label} series={series} accent={accent} />
      ) : (
        <p className="text-muted-foreground flex h-12 items-end text-xs">Current count</p>
      )}
      <p
        className={cn(
          'text-2xl font-semibold tabular-nums',
          accent === 'success' && 'text-success',
          accent === 'danger' && 'text-danger',
          accent === 'primary' && 'text-foreground'
        )}
      >
        {value}
      </p>
    </div>
  );
}

function Sparkline({
  label,
  series,
  accent,
}: {
  label: string;
  series: number[];
  accent: NonNullable<SparklineCardProps['accent']>;
}) {
  const peak = Math.max(1, ...series);
  const width = 100;
  const height = 48;
  const points = series.map((entry, index) => {
    const x = series.length <= 1 ? width / 2 : (index / (series.length - 1)) * width;
    const y = height - (entry / peak) * (height - 4) - 2;
    return { x, y };
  });
  const line = points
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`)
    .join(' ');
  const area =
    points.length > 0
      ? `${line} L ${points[points.length - 1].x.toFixed(2)} ${height} L ${points[0].x.toFixed(2)} ${height} Z`
      : '';

  const fill =
    accent === 'success'
      ? 'var(--success)'
      : accent === 'danger'
        ? 'var(--danger)'
        : accent === 'muted'
          ? 'var(--muted-foreground)'
          : 'var(--primary)';

  return (
    <div className="relative h-12 w-full" role="img" aria-label={`${label} trend`}>
      <svg viewBox={`0 0 ${width} ${height}`} className="size-full overflow-visible" aria-hidden>
        {area && <path d={area} fill={fill} opacity={0.85} />}
        {line && (
          <path
            d={line}
            fill="none"
            stroke="white"
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        )}
        {points.map((point, index) => (
          <circle
            key={index}
            cx={point.x}
            cy={point.y}
            r={1.6}
            fill="white"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
    </div>
  );
}

function dailySeries(
  start: dayjs.Dayjs,
  days: number,
  activity: AnalyticsActivity[],
  outcome: AnalyticsActivity['outcome'] | 'all'
): number[] {
  const buckets = Array.from({ length: days }, () => 0);
  for (const item of activity) {
    const index = dayjs(item.date).startOf('day').diff(start, 'day');
    if (index < 0 || index >= days) continue;
    if (outcome === 'all' || item.outcome === outcome) {
      buckets[index] += 1;
    }
  }
  return buckets;
}

export function AnalyticsPanel() {
  const { canManageCampaigns: isAdmin } = useWorkspaceRole();
  const [rangeValue, setRangeValue] = useState<AnalyticsRange>(ANALYTICS_DEFAULT_RANGE);
  const [customStart, setCustomStart] = useState(() =>
    dayjs().subtract(29, 'day').format('YYYY-MM-DD')
  );
  const [customEnd, setCustomEnd] = useState(() => dayjs().format('YYYY-MM-DD'));
  const [channelFilter, setChannelFilter] = useChannelFilter();
  const [syncing, setSyncing] = useState(false);
  const [syncNote, setSyncNote] = useState<string | null>(null);

  async function startSync() {
    setSyncing(true);
    setSyncNote(null);
    try {
      await apiFetch('/api/social/analytics/sync', { method: 'POST' });
      setSyncNote('Sync started. It runs in the background and can take a few minutes.');
    } catch (syncError) {
      setSyncNote(
        `The sync did not start: ${syncError instanceof Error ? syncError.message : 'unknown error'}`
      );
    } finally {
      setSyncing(false);
    }
  }

  const range = useMemo(() => {
    const endExclusive = dayjs().add(1, 'day').startOf('day');
    if (rangeValue === 'custom') {
      let start = dayjs(customStart).startOf('day');
      let end = dayjs(customEnd).add(1, 'day').startOf('day');
      if (!start.isValid()) start = endExclusive.subtract(30, 'day');
      if (!end.isValid() || !end.isAfter(start)) end = start.add(1, 'day');
      const maxEnd = start.add(ANALYTICS_MAX_RANGE_DAYS, 'day');
      if (end.isAfter(maxEnd)) end = maxEnd;
      return { start, end };
    }
    const days = Number(rangeValue);
    return { start: endExclusive.subtract(days, 'day'), end: endExclusive };
  }, [rangeValue, customStart, customEnd]);

  const days = Math.max(1, range.end.diff(range.start, 'day'));
  const { data, error, isLoading, mutate } = useAnalytics(range);

  const view = useMemo(
    () => (data ? filterSummary(data, channelFilter) : null),
    [data, channelFilter]
  );

  const channelPostCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (!data) return counts;
    for (const channel of data.channels) {
      counts.set(channel.id, channel.published + channel.failed);
    }
    return counts;
  }, [data]);

  const publishedSeries = useMemo(
    () => (view ? dailySeries(range.start, days, view.activity, 'published') : []),
    [view, range.start, days]
  );
  const failedSeries = useMemo(
    () => (view ? dailySeries(range.start, days, view.activity, 'error') : []),
    [view, range.start, days]
  );
  const allSeries = useMemo(
    () => (view ? dailySeries(range.start, days, view.activity, 'all') : []),
    [view, range.start, days]
  );
  const successSeries = useMemo(
    () =>
      publishedSeries.map((published, index) => {
        const total = published + failedSeries[index];
        return total === 0 ? 0 : Math.round((published / total) * 100);
      }),
    [publishedSeries, failedSeries]
  );

  const customInvalid =
    rangeValue === 'custom' &&
    (!dayjs(customStart).isValid() ||
      !dayjs(customEnd).isValid() ||
      !dayjs(customEnd)
        .startOf('day')
        .isAfter(dayjs(customStart).startOf('day').subtract(1, 'day')) ||
      dayjs(customEnd).startOf('day').diff(dayjs(customStart).startOf('day'), 'day') + 1 >
        ANALYTICS_MAX_RANGE_DAYS);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div className="space-y-3">
          <SegmentedControl
            label="Date range"
            options={ANALYTICS_RANGE_OPTIONS}
            value={rangeValue}
            onChange={setRangeValue}
          />
          {rangeValue === 'custom' && (
            <div className="flex flex-wrap items-end gap-3">
              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground font-medium">From</span>
                <Input
                  type="date"
                  value={customStart}
                  max={customEnd}
                  onChange={(event) => setCustomStart(event.target.value)}
                  className="h-9 w-auto"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground font-medium">To</span>
                <Input
                  type="date"
                  value={customEnd}
                  min={customStart}
                  max={dayjs().format('YYYY-MM-DD')}
                  onChange={(event) => setCustomEnd(event.target.value)}
                  className="h-9 w-auto"
                />
              </label>
              {customInvalid && (
                <p className="text-danger text-xs">
                  Pick a valid range up to {ANALYTICS_MAX_RANGE_DAYS} days.
                </p>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            hidden={!isAdmin}
            disabled={syncing}
            onClick={() => void startSync()}
          >
            <RefreshCw className={`mr-2 size-4 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Starting…' : 'Sync now'}
          </Button>
          <Button
            variant="secondary"
            disabled={!view || isLoading}
            onClick={() => view && downloadAnalyticsReport(view, range)}
          >
            <Download className="mr-2 size-4" />
            Download report
          </Button>
        </div>
      </div>

      {syncNote && (
        <p role="status" className="text-muted-foreground text-sm">
          {syncNote}{' '}
          <button type="button" className="underline" onClick={() => void mutate()}>
            Reload the numbers
          </button>
        </p>
      )}

      {error && !data ? (
        <EmptyState
          title="Could not load analytics"
          description={error instanceof Error ? error.message : undefined}
          action={<Button onClick={() => mutate()}>Try again</Button>}
        />
      ) : isLoading && !data ? (
        <p className="text-muted-foreground text-sm">Loading analytics…</p>
      ) : data && view ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <SparklineCard
              label="Posts Published"
              value={view.totals.published}
              series={publishedSeries}
              accent="primary"
            />
            <SparklineCard
              label="Success Rate"
              value={view.successRate === null ? '—' : `${view.successRate}%`}
              series={successSeries.length ? successSeries : [0]}
              accent="success"
            />
            <SparklineCard
              label="Failed Posts"
              value={view.totals.failed}
              series={failedSeries}
              accent="danger"
            />
            <SparklineCard label="Scheduled" value={view.totals.scheduled} accent="primary" />
            <SparklineCard label="Drafts" value={view.totals.drafts} accent="muted" />
            <SparklineCard
              label="Total Activity"
              value={view.totals.published + view.totals.failed}
              series={allSeries}
              accent="primary"
            />
          </div>

          <ActivityChart start={range.start} days={days} activity={view.activity} />

          <div className="space-y-3">
            <AnalyticsChannelPicker
              channels={data.channels}
              value={channelFilter}
              onChange={setChannelFilter}
              postCounts={channelPostCounts}
            />
            <ChannelBreakdown channels={view.channels} posts={view.posts} />
          </div>

          <BestTimesHeatmap integrationId={channelFilter === 'all' ? null : channelFilter} />

          <PostPerformance posts={view.posts} />

          <PostTimeline posts={view.posts} />
        </>
      ) : null}
    </div>
  );
}
