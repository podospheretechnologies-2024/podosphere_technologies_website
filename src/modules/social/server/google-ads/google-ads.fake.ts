import type { GaqlRow } from './google-ads-client';

/*
 * For tests: a Google that answers every query from one table of days, and the two tables of our
 * database that these numbers go into. Nothing here talks to the network.
 */

export interface FakeDay {
  level: 'campaign' | 'ad_group' | 'ad';
  /** As in our table: "<ad group>~<ad>" for an ad. */
  id: string;
  date: string;
  cost: number;
  impressions: number;
  clicks: number;
  conversions: number;
}

type Entities = Record<FakeDay['level'], (GaqlRow & { id: string })[]>;

export const statusOf = (row: GaqlRow) =>
  (row.adGroupAd ?? row.adGroup ?? row.campaign)?.status ?? 'ENABLED';

const micros = (amount: number) => Math.round(amount * 1_000_000);

/** What Google makes of these days: rates from the sums, whole numbers as text. */
function metricsOf(days: FakeDay[]) {
  const add = (key: 'impressions' | 'clicks' | 'conversions') =>
    days.reduce((sum, day) => sum + day[key], 0);
  const cost = days.reduce((sum, day) => sum + micros(day.cost), 0);
  const [impressions, clicks, conversions] = [
    add('impressions'),
    add('clicks'),
    add('conversions'),
  ];
  return {
    costMicros: String(cost),
    impressions: String(impressions),
    clicks: String(clicks),
    ctr: impressions ? clicks / impressions : undefined,
    averageCpc: clicks ? cost / clicks : undefined,
    conversions,
    conversionsValue: conversions * 100,
  };
}

const FROM = { campaign: 'campaign', ad_group: 'ad_group', ad_group_ad: 'ad' } as const;

export function fakeGoogle() {
  const google = {
    entities: { campaign: [], ad_group: [], ad: [] } as Entities,
    days: [] as FakeDay[],
    /** Every query that was sent. Google counts each as one operation. */
    queries: [] as string[],
    /** Answers a query in place of the table, for refusals and for the extra tables. */
    before: (() => null) as (query: string) => Response | Promise<Response | null> | null,
    answer(query: string): GaqlRow[] {
      const [, resource = ''] = query.match(/FROM (\w+)/) ?? [];
      const [, since = '', until = '9'] =
        query.match(/segments\.date BETWEEN '([\d-]+)' AND '([\d-]+)'/) ?? [];
      const inDates = google.days.filter((day) => day.date >= since && day.date <= until);
      const perDay = query.split(' FROM ')[0].includes('segments.date');
      const dates = [...new Set(inDates.map((day) => day.date))].sort();
      if (resource === 'customer') {
        const all = inDates.filter((day) => day.level === 'campaign');
        return perDay
          ? dates.map((date) => ({
              segments: { date },
              metrics: metricsOf(all.filter((day) => day.date === date)),
            }))
          : [{ metrics: metricsOf(all) }];
      }
      const level = FROM[resource as keyof typeof FROM];
      if (!level) return [];
      const rows = google.entities[level]
        .filter((row) => !query.includes("!= 'REMOVED'") || statusOf(row) !== 'REMOVED')
        .flatMap(({ id, ...row }): GaqlRow[] => {
          const own = inDates.filter((day) => day.level === level && day.id === id);
          return perDay
            ? own.map((day) => ({
                ...row,
                segments: { date: day.date },
                metrics: metricsOf([day]),
              }))
            : [{ ...row, metrics: metricsOf(own) }];
        });
      if (query.includes('ORDER BY metrics.cost_micros DESC')) {
        rows.sort((a, b) => Number(b.metrics?.costMicros) - Number(a.metrics?.costMicros));
      }
      return rows.slice(0, Number(query.match(/LIMIT (\d+)/)?.[1] ?? Infinity));
    },
    async fetch(_url: string | URL, init?: RequestInit): Promise<Response> {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      google.queries.push(query);
      return (
        (await google.before(query)) ??
        new Response(JSON.stringify([{ results: google.answer(query) }]))
      );
    },
  };
  return google;
}

/* ---------- our own tables ---------- */

type Row = Record<string, unknown>;

const plain = (value: unknown) => (value instanceof Date ? value.getTime() : value);

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([field, wanted]) => {
    if (field === 'OR') return (wanted as Row[]).some((part) => matches(row, part));
    const value = plain(row[field]);
    if (wanted === null || typeof wanted !== 'object' || wanted instanceof Date) {
      return value === plain(wanted);
    }
    return Object.entries(wanted).every(([test, raw]) => {
      const other = plain(raw) as number;
      if (test === 'in') return (raw as unknown[]).includes(value);
      if (test === 'lt') return (value as number) < other;
      if (test === 'lte') return (value as number) <= other;
      if (test === 'gte') return (value as number) >= other;
      if (test === 'gt') return (value as number) > other;
      throw new Error(`The fake does not know the filter "${test}".`);
    });
  });
}

/** `unique`: the fields that make a row one of a kind, as in the database. */
export function fakeTable(unique: string[]) {
  const rows: Row[] = [];
  const keyOf = (row: Row) => unique.map((field) => String(plain(row[field]))).join('|');
  const sum = (found: Row[], fields: Row) =>
    Object.fromEntries(
      Object.keys(fields).map((field) => [
        field,
        found.length === 0
          ? null
          : typeof found[0][field] === 'bigint'
            ? found.reduce((all, row) => all + (row[field] as bigint), BigInt(0))
            : // Six decimals, as the column has.
              Number(found.reduce((all, row) => all + Number(row[field]), 0).toFixed(6)),
      ])
    );
  return {
    rows,
    async findMany({ where = {} }: { where?: Row } = {}) {
      return rows.filter((row) => matches(row, where)).map((row) => ({ ...row }));
    },
    async findFirst({ where = {} }: { where?: Row } = {}) {
      return rows.find((row) => matches(row, where)) ?? null;
    },
    async createMany({ data, skipDuplicates }: { data: Row[]; skipDuplicates?: boolean }) {
      for (const item of data) {
        if (rows.some((row) => keyOf(row) === keyOf(item))) {
          if (skipDuplicates) continue;
          throw new Error(`Unique constraint: ${keyOf(item)}`);
        }
        rows.push({ ...item, details: item.details && JSON.parse(JSON.stringify(item.details)) });
      }
      return { count: data.length };
    },
    async updateMany({ where, data }: { where: Row; data: Row }) {
      const found = rows.filter((row) => matches(row, where));
      for (const row of found) Object.assign(row, data);
      return { count: found.length };
    },
    async deleteMany({ where }: { where: Row }) {
      const kept = rows.filter((row) => !matches(row, where));
      rows.splice(0, rows.length, ...kept);
      return {};
    },
    async aggregate({ where, _sum }: { where: Row; _sum: Row }) {
      return { _sum: sum(await this.findMany({ where }), _sum) };
    },
    async groupBy({ by, where, _sum }: { by: string[]; where: Row; _sum: Row }) {
      const groups = new Map<string, Row[]>();
      for (const row of rows.filter((one) => matches(one, where))) {
        const key = by.map((field) => String(plain(row[field]))).join('|');
        groups.set(key, [...(groups.get(key) ?? []), row]);
      }
      return [...groups.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([, found]) => ({
          ...Object.fromEntries(by.map((field) => [field, found[0][field]])),
          _sum: sum(found, _sum),
        }));
    },
  };
}
