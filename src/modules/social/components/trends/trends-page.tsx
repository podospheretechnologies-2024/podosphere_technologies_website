'use client';

import { Info, Plus, Rss } from 'lucide-react';
import { useState } from 'react';
import { UNASSIGNED_CLIENT_SCOPE } from '@/shared/config/client-scope';
import { Button } from '@/shared/components/ui/button';
import { EmptyState } from '@/shared/components/ui/empty-state';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import {
  TREND_HIDDEN_DAYS,
  TREND_KINDS,
  TREND_SECTIONS,
  TRENDS_HONEST_LINE,
  type TrendKind,
} from '../../config/trends';
import { useClientScope } from '../../hooks/use-client-scope';
import { useTrends } from '../../hooks/use-trends';
import { errorText, setTrendDismissed } from '../../lib/trends.client';
import type { TrendIdea, TrendItem } from '../../types/trend';
import { Empty, ErrorLine } from '../growth/growth-ui';
import { useWorkspaceRole } from '../shell/workspace-role-context';
import { AddTrendDialog } from './add-trend-dialog';
import { TrendDraftDialog } from './trend-draft-dialog';
import { TrendFeedsDialog } from './trend-feeds-dialog';
import { TrendIdeasPanel } from './trend-ideas-panel';
import { TrendList } from './trend-list';
import { TrendReels } from './trend-reels';
import { TrendOccasions, TrendSources } from './trend-side';
import { YouTubeTrends } from './youtube-trends';

export function TrendsPage() {
  const { selectedClientId, clients } = useClientScope();
  const { role } = useWorkspaceRole();
  if (!selectedClientId || selectedClientId === UNASSIGNED_CLIENT_SCOPE) {
    return (
      <EmptyState
        title="Pick a client first"
        description="Trends are shown for one client at a time. Choose one at the top of the page."
      />
    );
  }
  const rights = clients.find((client) => client.id === selectedClientId)?.rights;
  return (
    <TrendViews
      // Another client starts with closed dialogs and its own list.
      key={selectedClientId}
      clientId={selectedClientId}
      canDraft={role !== 'MEMBER' || Boolean(rights?.draft)}
      canManageFeeds={role !== 'MEMBER'}
    />
  );
}

type TrendView = 'topics' | 'reels' | 'youtube';
const VIEWS: { value: TrendView; label: string }[] = [
  { value: 'topics', label: 'Topics' },
  { value: 'reels', label: 'Instagram reels' },
  { value: 'youtube', label: 'YouTube, India' },
];

function TrendViews(props: ClientTrendsProps) {
  const [view, setView] = useState<TrendView>('topics');
  return (
    <div className="space-y-5">
      <SegmentedControl label="Where from" options={VIEWS} value={view} onChange={setView} />
      {view === 'topics' && <ClientTrends {...props} />}
      {view === 'reels' && <TrendReels clientId={props.clientId} canDraft={props.canDraft} />}
      {view === 'youtube' && <YouTubeTrends clientId={props.clientId} canDraft={props.canDraft} />}
    </div>
  );
}

type KindFilter = TrendKind | 'ALL';
const KIND_FILTERS: { value: KindFilter; label: string }[] = [
  { value: 'ALL', label: 'All' },
  ...TREND_KINDS,
];

/** What a draft is made from: an item alone, or an idea of the AI on an item. */
interface DraftSource {
  item: Pick<TrendItem, 'id' | 'title' | 'kind'>;
  idea: TrendIdea | null;
}

interface ClientTrendsProps {
  clientId: string;
  canDraft: boolean;
  canManageFeeds: boolean;
}

function ClientTrends({ clientId, canDraft, canManageFeeds }: ClientTrendsProps) {
  const [older, setOlder] = useState(false);
  const [kind, setKind] = useState<KindFilter>('ALL');
  const [dialog, setDialog] = useState<'add' | 'feeds' | null>(null);
  const [draft, setDraft] = useState<DraftSource | null>(null);
  const [dismissed, setDismissed] = useState<TrendItem | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const { data, error, mutate } = useTrends(clientId, older);

  async function mark(item: TrendItem, isDismissed: boolean) {
    setActionError(null);
    try {
      await setTrendDismissed(clientId, item.id, isDismissed);
      setDismissed(isDismissed ? item : null);
      await mutate();
    } catch (markError) {
      setActionError(errorText(markError));
    }
  }

  if (!data) {
    return error ? (
      <div className="flex flex-wrap items-center gap-3">
        <ErrorLine error={errorText(error)} />
        <Button size="sm" variant="secondary" onClick={() => void mutate()}>
          Try again
        </Button>
      </div>
    ) : (
      <Empty>Loading trends…</Empty>
    );
  }

  const isShown = (item: TrendItem) => kind === 'ALL' || item.kind === kind;
  const listProps = {
    canDraft,
    onWrite: (item: TrendItem) => setDraft({ item, idea: null }),
    onDismiss: (item: TrendItem) => void mark(item, true),
  };
  const sections = TREND_SECTIONS.map(({ origin, label }) => ({
    origin,
    label,
    items: data.items.filter((item) => item.origin === origin && isShown(item)),
  })).filter((section) => section.items.length > 0);
  const searches = data.searches.filter(isShown);

  return (
    <div className="space-y-5">
      <p className="border-border bg-surface text-muted-foreground flex items-start gap-2 rounded-xl border px-4 py-3 text-sm">
        <Info aria-hidden className="text-primary mt-0.5 size-4 shrink-0" />
        <span>{TRENDS_HONEST_LINE}</span>
      </p>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <SegmentedControl label="Kind" options={KIND_FILTERS} value={kind} onChange={setKind} />
        <label className="text-muted-foreground flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={older}
            onChange={(event) => setOlder(event.target.checked)}
            className="accent-primary size-4"
          />
          Show those over {TREND_HIDDEN_DAYS} days old
        </label>
        <div className="flex gap-2 sm:ml-auto">
          {canManageFeeds && (
            <Button size="sm" variant="secondary" onClick={() => setDialog('feeds')}>
              <Rss aria-hidden className="size-4" />
              Feeds
            </Button>
          )}
          {canDraft && (
            <Button size="sm" onClick={() => setDialog('add')}>
              <Plus aria-hidden className="size-4" />
              Add a trend
            </Button>
          )}
        </div>
      </div>

      {(actionError || error) && <ErrorLine error={actionError ?? errorText(error)} />}
      {dismissed && (
        <p role="status" className="text-muted-foreground text-sm">
          Hidden for {data.clientName}: “{dismissed.title.slice(0, 60)}”.{' '}
          <button
            type="button"
            className="text-primary font-medium hover:underline"
            onClick={() => void mark(dismissed, false)}
          >
            Undo
          </button>
        </p>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-5">
          <TrendIdeasPanel
            clientId={clientId}
            clientName={data.clientName}
            aiReady={data.aiReady}
            ideas={data.ideas}
            canDraft={canDraft}
            onChanged={() => mutate()}
            onMakeDraft={(idea) =>
              setDraft({
                item: { id: idea.itemId, title: idea.itemTitle, kind: idea.itemKind },
                idea,
              })
            }
          />
          {sections.map(({ origin, label, items }) => (
            <TrendList key={origin} title={label} items={items} {...listProps} />
          ))}
          {sections.length === 0 && data.items.length > 0 && (
            <Empty>Nothing of this kind right now. Choose “All” to see the rest.</Empty>
          )}
          {data.items.length === 0 && (
            <EmptyState
              title="Nothing to show yet"
              description="Add a trend by hand, or follow a few accounts under Instagram reels. Their posts are read once a day."
            />
          )}
          {data.googleNote ? (
            <Empty>{data.googleNote}</Empty>
          ) : (
            searches.length > 0 && (
              <details className="border-border bg-surface rounded-xl border">
                <summary className="cursor-pointer px-4 py-3 text-sm font-medium">
                  All searches on Google in India ({searches.length})
                  <span className="text-muted-foreground block text-xs font-normal">
                    Mostly news, films and sport. These are Google searches, not Instagram trends.
                  </span>
                </summary>
                <div className="border-border border-t">
                  <TrendList items={searches} {...listProps} />
                </div>
              </details>
            )
          )}
        </div>
        <div className="space-y-5">
          <TrendOccasions occasions={data.occasions} />
          <TrendSources sources={data.sources} />
        </div>
      </div>

      <AddTrendDialog
        open={dialog === 'add'}
        clientId={clientId}
        clientName={data.clientName}
        onClose={() => setDialog(null)}
        onAdded={() => {
          setDialog(null);
          void mutate();
        }}
      />
      {canManageFeeds && (
        <TrendFeedsDialog
          open={dialog === 'feeds'}
          onClose={() => setDialog(null)}
          onChanged={() => void mutate()}
        />
      )}
      <TrendDraftDialog
        // A new form for every trend or idea.
        key={draft ? `${draft.item.id}:${draft.idea?.id}` : 'closed'}
        open={draft !== null}
        clientId={clientId}
        source={draft}
        onClose={() => setDraft(null)}
        onMade={() => void mutate()}
      />
    </div>
  );
}
