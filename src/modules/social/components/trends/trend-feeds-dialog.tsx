'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { Modal } from '@/shared/components/ui/modal';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { TREND_FEED_NAME_MAX_LENGTH, TREND_REGIONS, type TrendRegion } from '../../config/trends';
import { useTrendFeeds } from '../../hooks/use-trends';
import { addTrendFeed, errorText, removeTrendFeed, trendTimeLabel } from '../../lib/trends.client';
import type { TrendFeedItem } from '../../types/trend';
import { Empty, ErrorLine } from '../growth/growth-ui';
import { regionLabel } from './trend-list';

interface TrendFeedsDialogProps {
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
}

const EMPTY_FORM = { name: '', url: '', region: 'UNKNOWN' as TrendRegion };

/** Owner and admin only: RSS or Atom feeds, for example of a trade magazine. */
export function TrendFeedsDialog({ open, onClose, onChanged }: TrendFeedsDialogProps) {
  const { data, error: loadError, mutate } = useTrendFeeds(open);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
      await mutate();
      onChanged();
    } catch (workError) {
      setError(errorText(workError));
    }
    setBusy(false);
  }

  function remove(feed: TrendFeedItem) {
    if (!window.confirm(`Remove the feed "${feed.name}"? Its items go off the page.`)) return;
    void run(() => removeTrendFeed(feed.id));
  }

  return (
    <Modal
      open={open}
      size="lg"
      title="Feeds"
      description="RSS or Atom feeds of news sites and blogs. They are read once a day and shown for every client. Only title, link, date and a short part of the text are kept."
      onClose={onClose}
    >
      <div className="space-y-5">
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await addTrendFeed(form);
              setForm(EMPTY_FORM);
            });
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1.5 text-sm font-medium">
              <span>Name</span>
              <Input
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                maxLength={TREND_FEED_NAME_MAX_LENGTH}
                placeholder="e.g. Fashion news"
              />
            </label>
            <label className="block space-y-1.5 text-sm font-medium">
              <span>Feed address</span>
              <Input
                type="url"
                value={form.url}
                onChange={(event) => setForm({ ...form, url: event.target.value })}
                placeholder="https://example.com/feed.xml"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedControl
              label="Region of the feed"
              options={TREND_REGIONS}
              value={form.region}
              onChange={(region) => setForm({ ...form, region })}
            />
            <Button
              type="submit"
              size="sm"
              disabled={busy || !form.name.trim() || !form.url.trim()}
            >
              {busy ? 'Reading…' : 'Add feed'}
            </Button>
          </div>
        </form>
        <ErrorLine error={error ?? (loadError ? errorText(loadError) : null)} />
        {data?.length === 0 && <Empty>No feeds yet.</Empty>}
        {data && data.length > 0 && (
          <ul className="divide-border divide-y">
            {data.map((feed) => (
              <li key={feed.id} className="flex items-start gap-3 py-3">
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-medium">{feed.name}</p>
                  <p className="text-muted-foreground truncate font-mono text-xs">{feed.url}</p>
                  <p
                    className={
                      feed.failed ? 'text-danger text-xs' : 'text-muted-foreground text-xs'
                    }
                  >
                    {regionLabel(feed.region)} ·{' '}
                    {feed.failed
                      ? `The last read failed: ${feed.note ?? 'no reason given'}`
                      : feed.lastOkAt && `last read ${trendTimeLabel(feed.lastOkAt)}`}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="danger-ghost"
                  disabled={busy}
                  onClick={() => remove(feed)}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
