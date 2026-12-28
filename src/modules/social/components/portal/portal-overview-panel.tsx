import Link from 'next/link';
import { CalendarClock, Contact, FileCheck2, Inbox, IndianRupee, UserRound } from 'lucide-react';
import { dayRangeLabel, instantDayLabel } from '@/shared/lib/day-label';
import {
  portalOverviewService, tilesOfOpenTabs,
  type PortalOverviewTileId,
} from '@/modules/social/server/portal/portal-overview.service';

function money(value: number, currency: string) {
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(0)}`;
  }
}

const TILE_ICONS: Record<PortalOverviewTileId, typeof CalendarClock> = {
  postsDue: CalendarClock,
  waitingApproval: FileCheck2,
  leads: Contact,
  inboxWaiting: Inbox,
  spend30d: IndianRupee,
  followers: UserRound,
};

export async function PortalOverviewPanel({
  organizationId,
  customerId,
  nav,
}: {
  organizationId: string;
  customerId: string;
  /** The tabs this client can open. */
  nav: readonly { href: string }[];
}) {
  const data = await portalOverviewService.get({ organizationId, customerId });
  const nf = new Intl.NumberFormat('en-IN');

  return (
    <>
      <div className="mb-6">
        <p className="text-muted-foreground text-sm">Your performance</p>
        <p className="text-muted-foreground mt-1 text-xs">
          A live snapshot of the channels and ads we manage for you. 30 days (30d) means{' '}
          {dayRangeLabel(data.range.from, data.range.to)}.
        </p>
      </div>

      {data.hasAnything ? null : (
        <p className="border-border bg-surface mb-4 rounded-xl border px-4 py-3 text-sm">
          Next, your team connects your accounts. After that your posts and numbers show here.
        </p>
      )}

      <div className="mb-10 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {tilesOfOpenTabs(data.stats, nav).map((stat) => {
          const Icon = TILE_ICONS[stat.id];
          return (
            <Link
              key={stat.id}
              href={stat.href}
              className="border-border bg-surface-muted/40 hover:bg-surface-muted/70 flex flex-col gap-3 rounded-xl border p-4 transition"
            >
              <div className="text-muted-foreground flex items-center gap-2 text-xs font-medium tracking-wide uppercase">
                <Icon className="size-3.5" />
                {stat.label}
              </div>
              <p className="text-2xl font-semibold tabular-nums">{stat.value}</p>
            </Link>
          );
        })}
      </div>

      {data.thisMonth.length > 0 ? (
        <section className="mb-10">
          <h3 className="text-foreground mb-4 text-lg font-semibold">What we did this month</h3>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.thisMonth.map((item) => (
              <li
                key={item.id}
                className="border-border bg-surface rounded-xl border px-4 py-3 shadow-sm"
              >
                <p className="text-foreground text-2xl font-bold">{item.value}</p>
                <p className="text-muted-foreground text-sm">{item.label}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {data.goals.length > 0 ? (
        <section className="mb-10">
          <h3 className="text-foreground mb-4 text-lg font-semibold">Goals</h3>
          <ul className="space-y-4">
            {data.goals.map((goal) => {
              const pct = Math.round((goal.current / goal.target) * 100);
              const currentLabel =
                goal.unit === 'money'
                  ? money(goal.current, goal.currency ?? 'INR')
                  : nf.format(goal.current);
              const targetLabel =
                goal.unit === 'money'
                  ? money(goal.target, goal.currency ?? 'INR')
                  : nf.format(goal.target);
              return (
                <li
                  key={goal.id}
                  className="border-border bg-surface rounded-xl border p-4 shadow-sm"
                >
                  <div className="mb-2 flex items-center justify-between gap-3 text-sm">
                    <span className="text-foreground font-medium">{goal.label}</span>
                    <span className="text-muted-foreground">
                      {currentLabel} / {targetLabel}
                    </span>
                  </div>
                  <div className="bg-surface-muted h-2 overflow-hidden rounded-full">
                    <div
                      className="bg-foreground h-full rounded-full"
                      style={{ width: `${Math.min(100, pct)}%` }}
                    />
                  </div>
                  {goal.id === 'budget' ? (
                    <p className="text-muted-foreground mt-2 text-xs">
                      {pct}% of planned budget used
                    </p>
                  ) : (
                    <p className="text-muted-foreground mt-2 text-xs">{pct}% of goal</p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {data.hasChannels ? (
        <>
          <h3 className="text-foreground mb-4 text-lg font-semibold">Recent posts</h3>
          {data.recentPosts.length === 0 ? (
            <div className="border-border bg-surface text-muted-foreground rounded-xl border p-12 text-center">
              No published posts yet.
            </div>
          ) : (
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {data.recentPosts.map((post) => {
                const card = (
                  <>
                    {post.thumbnailUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={post.thumbnailUrl}
                        alt=""
                        className="mb-4 aspect-square w-full rounded-lg object-cover"
                      />
                    ) : (
                      <div className="bg-surface-muted mb-4 aspect-square w-full rounded-lg" />
                    )}
                    <div className="mb-2 flex items-center gap-2">
                      {post.channelPicture ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={post.channelPicture} alt="" className="h-5 w-5 rounded-full" />
                      ) : null}
                      <span className="text-muted-foreground text-xs">
                        {post.channelName} · {instantDayLabel(post.publishedAt)}
                      </span>
                    </div>
                    {post.caption ? (
                      <p className="text-foreground mb-3 line-clamp-2 text-sm">{post.caption}</p>
                    ) : null}
                    <div className="text-muted-foreground flex gap-4 text-xs">
                      <span>♥ {nf.format(post.likes)}</span>
                      <span>💬 {nf.format(post.comments)}</span>
                      {post.reach != null ? <span>{nf.format(post.reach)} people reached</span> : null}
                    </div>
                  </>
                );
                return post.permalink ? (
                  <a
                    key={post.id}
                    href={post.permalink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="border-border bg-surface block rounded-xl border p-4 shadow-sm transition hover:shadow-md"
                  >
                    {card}
                  </a>
                ) : (
                  <div
                    key={post.id}
                    className="border-border bg-surface rounded-xl border p-4 shadow-sm"
                  >
                    {card}
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : null}
    </>
  );
}
