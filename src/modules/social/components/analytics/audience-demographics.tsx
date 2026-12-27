'use client';

import dayjs from 'dayjs';
import { useState } from 'react';
import { Card } from '@/shared/components/ui/card';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import type { AudienceRow, ChannelDemographics, MetaAccess } from '../../types/analytics';
import { metaAccessText } from './meta-access-note';

export interface AudienceChannel {
  id: string;
  name: string;
  providerIdentifier: string;
  demographics?: ChannelDemographics | null;
  access?: MetaAccess | null;
}

type Group = 'follower' | 'engaged';

const GROUPS = [
  { value: 'follower', label: 'Followers' },
  { value: 'engaged', label: 'Engaged audience' },
] as const;
const TOP_PLACES = 6;

const number = new Intl.NumberFormat('en-IN');
const countries = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'code' });

const GENDERS: { key: string; label: string; color: string }[] = [
  { key: 'F', label: 'Women', color: 'var(--ai)' },
  { key: 'M', label: 'Men', color: 'var(--primary)' },
  { key: 'U', label: 'Not said', color: 'var(--muted-foreground)' },
];
const CONTENT_TYPES = [
  { key: 'reels', label: 'Reels' },
  { key: 'feed', label: 'Posts' },
  { key: 'story', label: 'Stories' },
  { key: 'ad', label: 'Ads' },
];

const sum = (rows: AudienceRow[]) => rows.reduce((total, row) => total + row.value, 0);
const share = (value: number, total: number) =>
  total > 0 ? `${Math.round((value / total) * 100)}%` : '';

function countryName(code: string): string {
  try {
    return countries.of(code) ?? code;
  } catch {
    return code;
  }
}

/** Named rows with a bar each. The number is written out, so the bar only helps to compare. */
function BarList({
  title,
  note,
  rows,
  withShare = false,
}: {
  title: string;
  note?: string;
  rows: AudienceRow[];
  withShare?: boolean;
}) {
  if (rows.length === 0) return null;
  const peak = Math.max(1, ...rows.map((row) => row.value));
  const total = sum(rows);
  return (
    <section className="min-w-0 space-y-3">
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        {note && <p className="text-muted-foreground text-xs">{note}</p>}
      </div>
      <ul className="space-y-2.5">
        {rows.map((row) => (
          <li key={row.key} className="space-y-1">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate">{row.key}</span>
              <span className="shrink-0 tabular-nums">
                {number.format(row.value)}
                {withShare && (
                  <span className="text-muted-foreground"> · {share(row.value, total)}</span>
                )}
              </span>
            </div>
            <div className="bg-surface-muted h-1.5 overflow-hidden rounded-full" aria-hidden>
              <div
                className="bg-primary h-full rounded-full"
                style={{ width: `${(row.value / peak) * 100}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One line per age group, split by gender; the split is written under the bar as well. */
function AgeAndGender({ rows }: { rows: AudienceRow[] }) {
  const total = sum(rows);
  const byAge = new Map<string, Record<string, number>>();
  for (const { key, value } of rows) {
    const [age, gender = 'U'] = key.split('|');
    byAge.set(age, { ...byAge.get(age), [gender]: value });
  }
  const ages = [...byAge.entries()]
    .map(([age, parts]) => ({
      age,
      parts,
      total: Object.values(parts).reduce((all, value) => all + value, 0),
    }))
    .sort((a, b) => a.age.localeCompare(b.age, 'en', { numeric: true }));
  const peak = Math.max(1, ...ages.map((row) => row.total));

  return (
    <section className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Age and gender</h3>
        <ul className="text-muted-foreground flex flex-wrap gap-3 text-xs">
          {GENDERS.map(({ key, label, color }) => {
            const value = sum(rows.filter((row) => row.key.endsWith(`|${key}`)));
            return value > 0 ? (
              <li key={key} className="flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ background: color }} aria-hidden />
                {label} {share(value, total)}
              </li>
            ) : null;
          })}
        </ul>
      </div>
      <ul className="space-y-2.5">
        {ages.map((row) => (
          <li key={row.age} className="space-y-1">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span>{row.age}</span>
              <span className="shrink-0 tabular-nums">
                {number.format(row.total)}
                <span className="text-muted-foreground"> · {share(row.total, total)}</span>
              </span>
            </div>
            <div className="bg-surface-muted h-1.5 overflow-hidden rounded-full" aria-hidden>
              <div
                className="flex h-full gap-0.5"
                style={{ width: `${(row.total / peak) * 100}%` }}
              >
                {GENDERS.map(({ key, color }) =>
                  row.parts[key] ? (
                    <div
                      key={key}
                      className="h-full rounded-full"
                      style={{ flexGrow: row.parts[key], flexBasis: 0, background: color }}
                    />
                  ) : null
                )}
              </div>
            </div>
            <p className="text-muted-foreground text-xs tabular-nums">
              {GENDERS.filter(({ key }) => row.parts[key])
                .map(({ key, label }) => `${label} ${number.format(row.parts[key])}`)
                .join(' · ')}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Reach by audience and by content type; views where Meta gave no reach. */
function Last30Days({ numbers }: { numbers: ChannelDemographics['last30Days'] }) {
  const rowsOf = (parts: { key: string; label: string }[]) => {
    for (const [metric, name] of [
      ['reach', 'Reach'],
      ['views', 'Views'],
    ]) {
      const rows = parts.flatMap(({ key, label }) => {
        const value = numbers[`${metric}.${key}`];
        return value === undefined ? [] : [{ key: label, value }];
      });
      if (sum(rows) > 0) return { rows, note: `${name}, last 30 days, daily numbers added up` };
    }
    return { rows: [], note: '' };
  };
  const who = rowsOf([
    { key: 'followers', label: 'Followers' },
    { key: 'non_followers', label: 'Non-followers' },
  ]);
  const what = rowsOf(CONTENT_TYPES);
  return (
    <>
      <BarList title="Followers and non-followers" note={who.note} rows={who.rows} withShare />
      <BarList title="By content type" note={what.note} rows={what.rows} withShare />
    </>
  );
}

/** Who follows the Instagram accounts, and who reacts to them. */
export function AudienceDemographics({ channels }: { channels: AudienceChannel[] }) {
  const accounts = channels.filter((channel) => channel.providerIdentifier === 'instagram');
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [group, setGroup] = useState<Group>('follower');

  // Until someone picks one, the first account that has details.
  const channel =
    accounts.find(({ id }) => id === pickedId) ??
    accounts.find(({ demographics }) => demographics) ??
    accounts[0];
  if (!channel) return null;

  const { demographics, access } = channel;
  const people = demographics?.[group] ?? null;
  const other = group === 'follower' ? demographics?.engaged : demographics?.follower;
  const problem = access ? metaAccessText(channel.providerIdentifier, access) : null;
  // "Reconnect" already stands at the top of the page.
  const emptyText =
    access?.reason === 'permission' || access?.reason === 'token'
      ? 'Audience details show here once this account is reconnected.'
      : other
        ? 'Meta has no details about this group yet. It needs at least 100 people.'
        : (problem ??
          'No audience details yet. Meta shares them from 100 followers up, once a day.');

  return (
    <Card className="space-y-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-bold">Who your audience is</h2>
          <p className="text-muted-foreground mt-1 text-sm break-words">
            {channel.name} on Instagram
            {people ? `, ${dayjs(people.month).format('MMMM YYYY')}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {accounts.length > 1 && (
            <select
              aria-label="Instagram account"
              value={channel.id}
              onChange={(event) => setPickedId(event.target.value)}
              className="border-border bg-surface h-9 max-w-full rounded-lg border px-2 text-sm"
            >
              {accounts.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          )}
          <SegmentedControl
            label="Audience group"
            options={GROUPS}
            value={group}
            onChange={setGroup}
          />
        </div>
      </div>

      {people ? (
        <div className="grid gap-x-10 gap-y-8 md:grid-cols-2">
          {people.ageGender.length > 0 ? (
            <AgeAndGender rows={people.ageGender} />
          ) : (
            <>
              <BarList title="Age" rows={people.age} withShare />
              <BarList
                title="Gender"
                rows={people.gender.map(({ key, value }) => ({
                  key: GENDERS.find((gender) => gender.key === key)?.label ?? key,
                  value,
                }))}
                withShare
              />
            </>
          )}
          <div className="min-w-0 space-y-8">
            <BarList title="Top cities" rows={people.city.slice(0, TOP_PLACES)} />
            <BarList
              title="Top countries"
              rows={people.country
                .slice(0, TOP_PLACES)
                .map(({ key, value }) => ({ key: countryName(key), value }))}
            />
          </div>
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">{emptyText}</p>
      )}

      {demographics && Object.keys(demographics.last30Days).length > 0 && (
        <div className="border-border grid gap-x-10 gap-y-8 border-t pt-6 md:grid-cols-2">
          <Last30Days numbers={demographics.last30Days} />
        </div>
      )}
    </Card>
  );
}
