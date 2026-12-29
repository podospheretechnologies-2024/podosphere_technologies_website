import { vi } from 'vitest';

/**
 * For tests: Meta's ads API, answering from ONE table of days. Asked per day or for a whole period,
 * per ad or for the account, the answers always belong together. Every call is noted.
 */
export interface DayRow {
  ad: string;
  day: string;
  spend: number;
  impressions: number;
  clicks: number;
  link: number;
  leads: number;
  /** The row of this single day names the lead only by its pixel type. */
  pixelOnly?: boolean;
  landing: number;
  outbound?: number;
  purchases?: number;
  value?: number;
  video25?: number;
  age?: string;
}

/** 1 to 3 December, INR. */
export const DAYS: DayRow[] = [
  { ad: '31', day: '2026-12-01', spend: 100, impressions: 1000, clicks: 50, link: 40, leads: 2, landing: 30, outbound: 12, age: '18-24' },
  { ad: '31', day: '2026-12-02', spend: 150.5, impressions: 2000, clicks: 70, link: 60, leads: 3, landing: 45, outbound: 20, purchases: 2, value: 999.5, age: '25-34' },
  { ad: '32', day: '2026-12-01', spend: 49.5, impressions: 500, clicks: 10, link: 8, leads: 1, pixelOnly: true, landing: 5, age: '18-24' },
  { ad: '32', day: '2026-12-03', spend: 200, impressions: 4000, clicks: 100, link: 90, leads: 5, landing: 70, video25: 800, age: '25-34' },
]; // prettier-ignore

const REACH: Record<string, number> = {
  act_1: 5200,
  '10': 5200,
  '20': 5200,
  '31': 2500,
  '32': 3100,
};

interface Asked {
  path: string;
  params: Record<string, string>;
}

const action = (action_type: string, value: number) => ({ action_type, value: String(value) });

function insight(rows: DayRow[], level: string, id: string, perDay: boolean) {
  const sum = (field: keyof DayRow) =>
    rows.reduce((total, row) => total + (Number(row[field]) || 0), 0);
  const spend = Math.round(sum('spend') * 100) / 100;
  const [impressions, clicks, leads] = [sum('impressions'), sum('clicks'), sum('leads')];
  const onlyPixel = rows.length === 1 && rows[0].pixelOnly;
  const pixel = rows.filter((row) => row.pixelOnly).reduce((total, row) => total + row.leads, 0);
  const reach = perDay ? Math.round(impressions * 0.9) : REACH[id];
  const count = (field: keyof DayRow, type: string) =>
    sum(field) ? [action(type, sum(field))] : undefined;
  return {
    ...(level === 'account' ? {} : { [`${level}_id`]: id, [`${level}_name`]: NAMES[id] }),
    date_start: rows.map((row) => row.day).sort()[0],
    spend: String(spend),
    impressions: String(impressions),
    clicks: String(clicks),
    reach: String(reach),
    frequency: String(impressions / reach),
    ctr: ((clicks / impressions) * 100).toFixed(6),
    cpc: (spend / clicks).toFixed(6),
    cpm: ((spend / impressions) * 1000).toFixed(6),
    inline_link_clicks: String(sum('link')),
    cost_per_inline_link_click: (spend / sum('link')).toFixed(6),
    outbound_clicks: count('outbound', 'outbound_click'),
    video_p25_watched_actions: count('video25', 'video_view'),
    video_avg_time_watched_actions: level === 'ad' ? [action('video_view', 7)] : undefined,
    actions: [
      // `lead` holds every kind of lead, as Meta describes it.
      ...(leads && !onlyPixel ? [action('lead', leads)] : []),
      ...(pixel ? [action('offsite_conversion.fb_pixel_lead', pixel)] : []),
      action('landing_page_view', sum('landing')),
      ...(sum('purchases') ? [action('omni_purchase', sum('purchases'))] : []),
    ],
    action_values: count('value', 'omni_purchase'),
    purchase_roas: sum('value') ? [action('omni_purchase', sum('value') / spend)] : undefined,
    results: [{ indicator: 'actions:lead', values: [{ value: String(leads) }] }],
    cost_per_result: [{ indicator: 'actions:lead', values: [{ value: String(spend / leads) }] }],
    quality_ranking: level === 'ad' ? 'ABOVE_AVERAGE' : undefined,
    age: undefined as string | undefined,
  };
}

const NAMES: Record<string, string> = {
  '10': 'Diwali leads',
  '20': 'Women 25 to 45',
  '31': 'Video ad',
  '32': 'Picture ad',
};

const LISTS: Record<string, Record<string, unknown>[]> = {
  campaigns: [
    {
      id: '10',
      name: NAMES['10'],
      effective_status: 'ACTIVE',
      objective: 'OUTCOME_LEADS',
      lifetime_budget: '1000000',
      start_time: '2026-11-20T00:00:00+0530',
      stop_time: '2026-12-31T23:59:00+0530',
      bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
    },
  ],
  adsets: [
    {
      id: '20',
      name: NAMES['20'],
      effective_status: 'ACTIVE',
      campaign_id: '10',
      campaign: { id: '10', name: NAMES['10'] },
      daily_budget: '30050',
      start_time: '2026-11-21T00:00:00+0530',
      bid_strategy: 'COST_CAP',
      attribution_spec: [
        { event_type: 'CLICK_THROUGH', window_days: 7 },
        { event_type: 'VIEW_THROUGH', window_days: 1 },
      ],
      targeting: {
        age_min: 25,
        age_max: 45,
        geo_locations: { countries: ['IN'], cities: [{ name: 'Jaipur' }] },
        flexible_spec: [{ interests: [{ name: 'Sarees' }] }],
      },
      learning_stage_info: { status: 'SUCCESS' },
    },
  ],
  ads: ['32', '31'].map((id) => ({
    id,
    name: NAMES[id],
    effective_status: id === '31' ? 'ACTIVE' : 'PAUSED',
    campaign_id: '10',
    adset_id: '20',
    campaign: { id: '10', name: NAMES['10'] },
    adset: { id: '20', name: NAMES['20'] },
    creative: { title: `Title ${id}`, body: `Text ${id}`, thumbnail_url: `https://x/${id}.jpg` },
  })),
  recommendations: [{ object_ids: ['20', '31'] }],
  customaudiences: [{ id: '900', name: 'Buyers' }],
};

/** What a test can change about Meta: a list, or an answer in place of the usual one. */
export function fakeMeta(days: DayRow[] = DAYS) {
  const calls: Asked[] = [];
  const meta = {
    calls,
    lists: structuredClone(LISTS),
    days,
    /** Return a Response to answer differently, or throw as a broken connection does. */
    instead: null as
      null | ((asked: Asked) => Response | undefined | Promise<Response | undefined>),
    /** The calls since the last time, and forgets them. */
    take(): number {
      return calls.splice(0).length;
    },
  };
  const answer = async (input: string | URL | Request): Promise<Response> => {
    const url = new URL(String(input));
    const asked = {
      path: url.pathname.replace(/^\/v1\//, ''),
      params: Object.fromEntries(url.searchParams),
    };
    calls.push(asked);
    const other = await meta.instead?.(asked);
    if (other) return other;
    const edge = asked.path.split('/')[1];
    const { params } = asked;
    // Meta sends only what was asked for.
    const fields = new Set([
      'id',
      'date_start',
      'age',
      ...(params.fields ?? '').replace(/\{[^}]*\}/g, '').split(','),
    ]);
    const send = (rows: Record<string, unknown>[]) =>
      Response.json({
        data: rows.map((row) =>
          Object.fromEntries(Object.entries(row).filter(([field]) => fields.has(field)))
        ),
      });
    if (edge !== 'insights') return send(meta.lists[edge] ?? []);
    const { since, until } = JSON.parse(params.time_range) as { since: string; until: string };
    const level = params.level ?? (asked.path.startsWith('act_') ? 'account' : 'ad');
    const own = asked.path.startsWith('act_') ? null : asked.path.split('/')[0];
    const idOf = (row: DayRow) =>
      ({ account: 'act_1', campaign: '10', adset: '20', ad: row.ad })[level] ?? row.ad;
    const groups = new Map<string, DayRow[]>();
    for (const row of meta.days) {
      if (row.day < since || row.day > until || (own && row.ad !== own)) continue;
      const key = [
        idOf(row),
        params.time_increment ? row.day : '',
        params.breakdowns === 'age' ? row.age : '',
      ].join('|');
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    const data = [...groups.values()].map((rows) => ({
      ...insight(rows, level, idOf(rows[0]), Boolean(params.time_increment)),
      ...(params.breakdowns === 'age' ? { age: rows[0].age } : {}),
    }));
    return send(data);
  };
  vi.stubGlobal('fetch', vi.fn(answer));
  return meta;
}

export const metaError = (
  code: number,
  message: string,
  headers?: Record<string, string>,
  error_subcode?: number
) => Response.json({ error: { code, message, error_subcode } }, { status: 400, headers });
