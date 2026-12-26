'use client';

import Link from 'next/link';
import {
  AlertTriangle,
  CalendarClock,
  Contact,
  FileEdit,
  Inbox,
  IndianRupee,
  Users,
  UserRound,
} from 'lucide-react';
import { dayRangeLabel } from '@/shared/lib/day-label';
import { SOCIAL_BASE_PATH } from '../../config/navigation';
import { useAgencyOverview } from '../../hooks/use-overview';
import { useClientScope } from '../../hooks/use-client-scope';
import { NeedsAttention } from '../insights/needs-attention';

function formatCount(value: number | null | undefined): string {
  if (value == null) return '—';
  return value.toLocaleString('en-IN');
}

function formatSpend(value: number | null | undefined): string {
  if (value == null) return '—';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(value);
}

export function AgencyOverviewPanel() {
  const { selectedClientId, clients } = useClientScope();
  const { data, error, isLoading } = useAgencyOverview();
  const label =
    selectedClientId === 'unassigned'
      ? 'Unassigned channels'
      : selectedClientId
        ? (clients.find((c) => c.id === selectedClientId)?.name ?? 'Selected client')
        : 'All clients';

  const range = data ? dayRangeLabel(data.range.from, data.range.to) : null;
  const cards: {
    key: string;
    label: string;
    value: string;
    /** What the number counts and for which days. */
    note?: string | null;
    href: string;
    icon: typeof Users;
  }[] = [
    {
      key: 'postsDue',
      label: 'Posts due (7d)',
      value: formatCount(data?.postsDue),
      href: `${SOCIAL_BASE_PATH}/calendar`,
      icon: CalendarClock,
    },
    {
      key: 'drafts',
      label: 'Drafts',
      value: formatCount(data?.drafts),
      href: `${SOCIAL_BASE_PATH}/calendar`,
      icon: FileEdit,
    },
    {
      key: 'leads',
      label: 'Leads saved here (30d)',
      value: formatCount(data?.leads),
      note: range && `${range}, from all sources`,
      href: `${SOCIAL_BASE_PATH}/leads`,
      icon: Contact,
    },
    {
      key: 'inboxWaiting',
      label: 'Inbox waiting',
      value: formatCount(data?.inboxWaiting),
      href: `${SOCIAL_BASE_PATH}/inbox`,
      icon: Inbox,
    },
    {
      key: 'syncErrors',
      label: 'Sync errors',
      value: formatCount(data?.syncErrors),
      href: `${SOCIAL_BASE_PATH}/channels`,
      icon: AlertTriangle,
    },
    {
      key: 'spend30d',
      label: 'Ad spend (30d)',
      value: formatSpend(data?.spend30d),
      note: range,
      href: `${SOCIAL_BASE_PATH}/ads`,
      icon: IndianRupee,
    },
    {
      key: 'followers',
      label: 'Followers',
      value: formatCount(data?.followers),
      href: `${SOCIAL_BASE_PATH}/analytics`,
      icon: UserRound,
    },
    {
      key: 'clients',
      label: 'Clients',
      value: formatCount(data?.clients),
      href: `${SOCIAL_BASE_PATH}/clients`,
      icon: Users,
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <p className="text-muted-foreground text-sm">Agency overview · {label}</p>
        <p className="text-muted-foreground mt-1 text-xs">
          Saved numbers from the regular sync, not live.
        </p>
      </div>

      {data?.unassigned && data.unassigned.channels > 0 ? (
        // R3: unmapped channels are shown on their own line, never inside the client totals.
        <div className="border-danger/30 bg-danger/5 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm">
          <p>
            <span className="font-semibold">
              {formatCount(data.unassigned.channels)}{' '}
              {data.unassigned.channels === 1 ? 'channel is' : 'channels are'} not mapped to a
              client
            </span>
            {data.unassigned.followers != null
              ? ` · ${formatCount(data.unassigned.followers)} followers`
              : ''}
            <span className="text-muted-foreground"> · not counted in the totals below</span>
          </p>
          <Link
            href={`${SOCIAL_BASE_PATH}/clients/sort`}
            className="bg-foreground text-background rounded-lg px-3 py-1.5 text-xs font-semibold"
          >
            Map Pages
          </Link>
        </div>
      ) : null}

      {error && (
        <p className="text-danger text-sm">
          {error instanceof Error ? error.message : 'Could not load overview'}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <Link
              key={card.key}
              href={card.href}
              className="border-border bg-surface-muted/40 hover:bg-surface-muted/70 flex flex-col gap-3 rounded-xl border p-4 transition"
            >
              <div className="text-muted-foreground flex items-center gap-2 text-xs font-medium tracking-wide uppercase">
                <Icon className="size-3.5" />
                {card.label}
              </div>
              <p className="text-2xl font-semibold tabular-nums">
                {isLoading && !data ? '…' : card.value}
              </p>
              {card.note && <p className="text-muted-foreground text-xs">{card.note}</p>}
            </Link>
          );
        })}
      </div>

      <NeedsAttention />
    </div>
  );
}
