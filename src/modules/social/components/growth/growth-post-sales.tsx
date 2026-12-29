'use client';

import { useState, type ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { channelNames, providerLabel } from '../../lib/portal-calendar';
import { formatMoneyParts, moneyParts } from '../../lib/money-parts';
import type {
  PostSalesPanel,
  PostSalesRow,
  PostSalesSummary,
  SalesSum,
} from '../../types/post-sales';
import { count, errorText, growthCall, useGrowth } from './growth-api';
import { PostSalesTools } from './growth-post-sales-tools';
import { Empty, ErrorLine, Panel, Pill } from './growth-ui';

export const DAY_OPTIONS = [
  { value: '30', label: '30 days' },
  { value: '60', label: '60 days' },
  { value: '90', label: '90 days' },
] as const;
export type PostSalesDays = (typeof DAY_OPTIONS)[number]['value'];
/** Shopify hands over no orders from before that. */
const SHOPIFY_DAYS = 60;
const SHOWN_POSTS = 15;

const CODE_HINT = 'The customer paid with a coupon code of this post.';
const LAST_CLICK_HINT = 'The last visit before the order came from a tracked link of this post.';
const EARLIER_HINT =
  'The customer first came from a tracked link of this post, but bought on a later visit. Not in Orders and Sales.';
const CLICKS_HINT =
  'All openings of the short links of this post so far, also by the platforms themselves. Pinterest links are not counted here.';

export function usePostSales(days: PostSalesDays) {
  return useGrowth<PostSalesPanel>(`/post-sales?days=${days}`, { keepPreviousData: true });
}

const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const date = (iso: string) =>
  new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
const sales = (sum: SalesSum) => (sum.orders ? formatMoneyParts(sum.sales) : '–');
const orders = (sum: SalesSum) => (sum.orders ? count(sum.orders) : '0');

function Notice({ children }: { children: ReactNode }) {
  return <p className="bg-surface-muted rounded-lg px-3 py-2 text-sm">{children}</p>;
}

/** What the person has to know about the numbers before reading them. */
function Notices({ data, wasRead }: { data: PostSalesPanel; wasRead: boolean }) {
  const { state, error, syncedAt, unreadSince } = data.sync;
  const totals = data.summary?.totals;
  const matched =
    totals && totals.code.orders + totals.last_click.orders + totals.first_click.orders;
  return (
    <>
      {state === 'codes_only' && (
        <Notice>
          Shopify does not tell this app where customers came from, because protected customer data
          is not allowed for it. So orders are matched by coupon code only. Allow it in the
          app&apos;s settings on Shopify, then press Refresh.
        </Notice>
      )}
      {state === 'capped' && syncedAt && (
        <Notice>
          This store has more orders than one check can read. Orders changed up to{' '}
          {dateTime(syncedAt)} are in, so the numbers are not complete yet. Press Refresh, or it
          goes on tomorrow morning.
        </Notice>
      )}
      {error && state !== 'codes_only' && (
        <p className="text-danger text-sm">
          {state === 'refused' ? 'Shopify did not let us read the orders.' : 'The last check:'}{' '}
          {error} {wasRead && 'The numbers below are from earlier.'}
        </p>
      )}
      {!wasRead && !error && (
        <Notice>
          The orders of this store have not been read yet. Press Refresh, or look again tomorrow
          morning.
        </Notice>
      )}
      {wasRead && unreadSince && state !== 'capped' && state !== 'refused' && (
        <Notice>
          Older orders, from {date(unreadSince)} on, still have to be read, so the numbers may not
          be complete yet. This happens after a code was added or removed, and in a store with many
          orders. Press Refresh, or it goes on tomorrow morning.
        </Notice>
      )}
      {wasRead && matched === 0 && Boolean(data.summary?.coverage.orders) && (
        <Notice>
          No order could be matched to a post in these days. That needs a tracked link in the post,
          or a coupon code that appears only there.
        </Notice>
      )}
    </>
  );
}

function HowSure({ post }: { post: PostSalesRow }) {
  if (!post.total.orders) return <span className="text-muted-foreground">–</span>;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {post.code.orders > 0 && (
        <span title={CODE_HINT}>
          <Pill tone="good">Code used {count(post.code.orders)}</Pill>
        </span>
      )}
      {post.lastClick.orders > 0 && (
        <span title={LAST_CLICK_HINT}>
          <Pill tone="info">Last click {count(post.lastClick.orders)}</Pill>
        </span>
      )}
    </span>
  );
}

function EarlierClick({ sum }: { sum: SalesSum }) {
  if (!sum.orders) return <span className="text-muted-foreground">–</span>;
  return (
    <span className="text-muted-foreground whitespace-nowrap" title={EARLIER_HINT}>
      {plural(sum.orders, 'order')} · {formatMoneyParts(sum.sales)}
    </span>
  );
}

function PostName({ post }: { post: PostSalesRow }) {
  const url = post.channels.find((channel) => channel.url)?.url;
  if (!url) return <>{post.title}</>;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="text-primary underline">
      {post.title}
    </a>
  );
}

const channels = (post: PostSalesRow) => channelNames(post.channels) || '–';

function CodesAndLinks({
  post,
  canEdit,
  onOpen,
}: {
  post: PostSalesRow;
  canEdit: boolean;
  onOpen: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {post.codes.map(({ id, code }) => (
        <Pill key={id}>{code}</Pill>
      ))}
      {post.links.length > 0 && <Pill>{plural(post.links.length, 'link')}</Pill>}
      {(canEdit || post.links.length > 0) && post.publishedAt && (
        <Button
          size="sm"
          variant="secondary"
          className="h-7 whitespace-nowrap"
          onClick={onOpen}
          aria-label={`Code and links of ${post.title}`}
        >
          {canEdit ? 'Add code / Get link' : 'Show links'}
        </Button>
      )}
    </div>
  );
}

interface RestRow {
  label: string;
  hint: string;
  sum: SalesSum;
}

/** The orders no post can claim, so the table adds up to all orders. */
function restRows({ channels: known, totals }: PostSalesSummary): RestRow[] {
  return [
    ...known.map(({ channel, ...sum }) => ({
      label: `From ${providerLabel(channel)}, post not known`,
      hint: 'A post, the profile or an ad without tags',
      sum,
    })),
    {
      label: 'Other sources',
      hint: 'Search, ads, email, direct visits and other websites',
      sum: totals.other,
    },
    {
      label: 'Not known',
      hint: 'Shopify did not say where the customer came from',
      sum: totals.unknown,
    },
  ];
}

const HEADERS: { label: string; hint?: string; right?: boolean }[] = [
  { label: 'Post' },
  { label: 'Channel' },
  { label: 'Date' },
  { label: 'Clicks', hint: CLICKS_HINT, right: true },
  { label: 'Orders', right: true },
  { label: 'Sales', right: true },
  { label: 'How sure' },
  { label: 'Earlier click', hint: EARLIER_HINT },
  { label: 'Code / link' },
];

interface ListProps {
  posts: PostSalesRow[];
  summary: PostSalesSummary;
  wasRead: boolean;
  canEdit: boolean;
  onOpen: (postGroup: string) => void;
}

/** Every order but the earlier clicks, which have a column of their own. */
function totalOf({ totals }: PostSalesSummary): SalesSum {
  const counted = [totals.code, totals.last_click, totals.channel, totals.other, totals.unknown];
  return {
    orders: counted.reduce((sum, part) => sum + part.orders, 0),
    sales: moneyParts(counted.flatMap((part) => part.sales)),
  };
}

/** Why the total is less than all orders. */
function totalHint({ totals }: PostSalesSummary): string | null {
  const { orders: earlier } = totals.first_click;
  return earlier ? `Without the ${plural(earlier, 'order')} under Earlier click` : null;
}

/** Wide screens. */
function SalesTable({ posts, summary, wasRead, canEdit, onOpen }: ListProps) {
  return (
    <div className="hidden overflow-x-auto lg:block">
      <table className="w-full text-sm tabular-nums">
        <caption className="sr-only">Orders and sales by post</caption>
        <thead className="text-muted-foreground text-xs">
          <tr className="border-border border-b">
            {HEADERS.map(({ label, hint, right }) => (
              <th
                key={label}
                scope="col"
                title={hint}
                className={`px-2 py-1.5 font-medium ${right ? 'text-right' : 'text-left'}`}
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {posts.map((post) => (
            <tr key={post.postGroup} className="border-border border-b align-top">
              <th scope="row" className="max-w-64 px-2 py-2 text-left font-normal break-words">
                <PostName post={post} />
              </th>
              <td className="px-2 py-2">{channels(post)}</td>
              <td className="px-2 py-2 whitespace-nowrap">
                {post.publishedAt ? date(post.publishedAt) : '–'}
              </td>
              <td className="px-2 py-2 text-right">{count(post.clicks)}</td>
              <td className="px-2 py-2 text-right font-semibold">
                {wasRead ? orders(post.total) : '–'}
              </td>
              <td className="px-2 py-2 text-right font-semibold whitespace-nowrap">
                {sales(post.total)}
              </td>
              <td className="px-2 py-2">
                <HowSure post={post} />
              </td>
              <td className="px-2 py-2">
                <EarlierClick sum={post.earlierClick} />
              </td>
              <td className="px-2 py-2">
                <CodesAndLinks
                  post={post}
                  canEdit={canEdit}
                  onOpen={() => onOpen(post.postGroup)}
                />
              </td>
            </tr>
          ))}
        </tbody>
        {wasRead && (
          <tfoot>
            {restRows(summary).map(({ label, hint, sum }) => (
              <tr key={label} className="border-border border-b">
                <th scope="row" colSpan={4} className="px-2 py-2 text-left font-normal">
                  {label}
                  <span className="text-muted-foreground block text-xs">{hint}</span>
                </th>
                <td className="px-2 py-2 text-right">{orders(sum)}</td>
                <td className="px-2 py-2 text-right whitespace-nowrap">{sales(sum)}</td>
                <td colSpan={3} />
              </tr>
            ))}
            <tr className="font-semibold">
              <th scope="row" colSpan={4} className="px-2 py-2 text-left">
                Total
                <span className="text-muted-foreground block text-xs font-normal">
                  {totalHint(summary)}
                </span>
              </th>
              <td className="px-2 py-2 text-right">{orders(totalOf(summary))}</td>
              <td className="px-2 py-2 text-right whitespace-nowrap">{sales(totalOf(summary))}</td>
              <td />
              <td className="px-2 py-2 font-normal" colSpan={2}>
                <EarlierClick sum={summary.totals.first_click} />
              </td>
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

/** Phones: the same, one card per post. */
function SalesCards({ posts, summary, wasRead, canEdit, onOpen }: ListProps) {
  return (
    <div className="flex flex-col gap-3 lg:hidden">
      <ul className="flex flex-col gap-3">
        {posts.map((post) => (
          <li
            key={post.postGroup}
            className="border-border flex flex-col gap-2 rounded-xl border p-3"
          >
            <p className="text-sm font-semibold break-words">
              <PostName post={post} />
            </p>
            <p className="text-muted-foreground text-xs">
              {channels(post)}
              {post.publishedAt && ` · ${date(post.publishedAt)}`}
              {post.clicks !== null && ` · ${plural(post.clicks, 'click')}`}
            </p>
            {wasRead && (
              <p className="text-sm tabular-nums">
                <b>{plural(post.total.orders, 'order')}</b>
                {post.total.orders > 0 && <b> · {sales(post.total)}</b>}
              </p>
            )}
            {post.total.orders > 0 && <HowSure post={post} />}
            {post.earlierClick.orders > 0 && (
              <p className="text-xs">
                Earlier click: <EarlierClick sum={post.earlierClick} />
              </p>
            )}
            <CodesAndLinks post={post} canEdit={canEdit} onOpen={() => onOpen(post.postGroup)} />
          </li>
        ))}
      </ul>
      {wasRead && (
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 text-sm tabular-nums">
          {[
            ...restRows(summary),
            { label: 'Total', hint: totalHint(summary), sum: totalOf(summary) },
          ].map(({ label, hint, sum }) => (
            <div key={label} className="contents">
              <dt>
                {label}
                <span className="text-muted-foreground block text-xs">{hint}</span>
              </dt>
              <dd className="text-right">
                {orders(sum)}
                {sum.orders > 0 && <span className="block">{sales(sum)}</span>}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

function Legend() {
  return (
    <dl className="text-muted-foreground flex flex-col gap-1 text-xs">
      {[
        [
          'Code used',
          `Surest. ${CODE_HINT} A code on several posts counts for the latest post before the order.`,
        ],
        ['Last click', `Quite sure. ${LAST_CLICK_HINT}`],
        ['Earlier click', `A hint. ${EARLIER_HINT}`],
      ].map(([term, text]) => (
        <div key={term}>
          <dt className="text-foreground inline font-medium">{term}: </dt>
          <dd className="inline">{text}</dd>
        </div>
      ))}
    </dl>
  );
}

function TrackingSwitch({
  data,
  onSaved,
}: {
  data: PostSalesPanel;
  onSaved: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { linkTracking, sampleLink, url } = data.store;

  async function save(postLinkTracking: boolean) {
    setBusy(true);
    setError(null);
    try {
      await growthCall('/post-sales/settings', 'PUT', { postLinkTracking });
      await onSaved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="border-border border-t pt-3">
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={linkTracking}
          disabled={!data.canApprove || busy}
          onChange={(e) => void save(e.target.checked)}
        />
        <span>
          Track sales from post links
          <span className="text-muted-foreground block text-xs">
            {linkTracking ? 'On' : 'Off'}. When a post goes out, links to this store in it and in
            its first comment are swapped for a tracked link. The rest of the text stays as
            approved, and posts that are already out do not change.
            {!data.canApprove && ' Changing this needs the Approve right.'}
          </span>
        </span>
      </label>
      <dl className="mt-2 ml-5 grid grid-cols-1 gap-x-3 text-xs sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-y-1">
        <dt className="text-muted-foreground">Link in your text</dt>
        <dd className="mb-1 break-all sm:mb-0">{url}</dd>
        <dt className="text-muted-foreground">Followers will see, for example</dt>
        <dd className="break-words">
          {sampleLink.slice(0, sampleLink.indexOf('/l/'))}
          <wbr />
          {sampleLink.slice(sampleLink.indexOf('/l/'))}
        </dd>
      </dl>
      <ul className="text-muted-foreground mt-2 ml-5 list-disc pl-4 text-xs">
        <li>
          Only links that start with https:// or http:// are tracked
          {url && `, not “${url.replace(/^https?:\/\//, '')}” alone`}.
        </li>
        <li>Instagram: a link in a caption cannot be tapped, so use a code or a bio link there.</li>
        <li>
          Pinterest: the pin keeps the full store address, with the tracking added at its end.
        </li>
      </ul>
      <ErrorLine error={error} />
    </div>
  );
}

export function PostSalesSection({
  days,
  onDays,
}: {
  days: PostSalesDays;
  onDays: (days: PostSalesDays) => void;
}) {
  const { data, error, isLoading, mutate } = usePostSales(days);
  const [busy, setBusy] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [openGroup, setOpenGroup] = useState<string | null>(null);

  async function refresh() {
    setBusy(true);
    setRefreshError(null);
    try {
      await growthCall('/post-sales/refresh', 'POST');
    } catch (e) {
      setRefreshError(errorText(e));
    } finally {
      // Also after an error: the reason of the last check is part of the answer.
      await mutate().catch(() => undefined);
      setBusy(false);
    }
  }

  const summary = data?.summary;
  if (!data || !data.store.connected || !summary) {
    return (
      <Panel title="Sales from posts">
        <ErrorLine error={error?.message ?? null} />
        {isLoading && <Empty>Loading…</Empty>}
        {data && !data.store.connected && (
          <Empty>
            Connect this client&apos;s Shopify store in Setup to see which posts bring orders.
          </Empty>
        )}
      </Panel>
    );
  }

  const { coverage, posts } = summary;
  const wasRead = data.sync.state !== null || coverage.orders + coverage.cancelled > 0;
  const shown = showAll ? posts : posts.slice(0, SHOWN_POSTS);
  const list = {
    posts: shown,
    summary,
    wasRead,
    canEdit: data.canEdit,
    onOpen: setOpenGroup,
  };
  const open = posts.find((post) => post.postGroup === openGroup);
  const currencies = totalOf(summary).sales.length;

  return (
    <Panel
      title="Sales from posts"
      action={
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl label="Days" options={DAY_OPTIONS} value={days} onChange={onDays} />
          {data.canEdit && (
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => void refresh()}>
              {busy ? 'Reading orders…' : 'Refresh'}
            </Button>
          )}
        </div>
      }
    >
      <div className="text-muted-foreground flex flex-col gap-1 text-xs">
        <p>Which post brought how many Shopify orders. Each order counts once.</p>
        <p>
          Sales is the order total as it stands now. Cash on delivery orders count before they are
          paid. A returned order still counts as an order, only its amount goes down.
        </p>
        {wasRead && (
          <p className="text-foreground text-sm">
            Shopify told us where {count(coverage.known)} of {plural(coverage.orders, 'order')} came
            from.
            {coverage.cancelled > 0 &&
              ` ${plural(coverage.cancelled, 'cancelled order is', 'cancelled orders are')} left out.`}
          </p>
        )}
        {data.sync.syncedAt && data.sync.state !== 'capped' && (
          <p>Last checked: {dateTime(data.sync.syncedAt)}</p>
        )}
        {Number(days) > SHOPIFY_DAYS && (
          <p>
            Shopify only hands over orders of the last {SHOPIFY_DAYS} days. Older ones are here only
            if they were read back then.
          </p>
        )}
        {currencies > 1 && <p>Amounts in different currencies are shown side by side.</p>}
      </div>
      <ErrorLine error={refreshError ?? error?.message ?? null} />
      <Notices data={data} wasRead={wasRead} />

      {posts.length === 0 && <Empty>No published posts in these days.</Empty>}
      {(posts.length > 0 || wasRead) && (
        <>
          <SalesTable {...list} />
          <SalesCards {...list} />
        </>
      )}
      {posts.length > SHOWN_POSTS && (
        <Button
          size="sm"
          variant="ghost"
          className="self-start"
          onClick={() => setShowAll(!showAll)}
        >
          {showAll ? 'Show fewer posts' : `Show all ${count(posts.length)} posts`}
        </Button>
      )}
      <Legend />
      <TrackingSwitch data={data} onSaved={() => mutate()} />
      {open && (
        <PostSalesTools
          post={open}
          posts={posts}
          storeUrl={data.store.url}
          canEdit={data.canEdit}
          onChanged={() => mutate()}
          onClose={() => setOpenGroup(null)}
        />
      )}
    </Panel>
  );
}
