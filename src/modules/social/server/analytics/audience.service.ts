import 'server-only';
import { lastDays } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { orgTimeZone } from '@/shared/server/org-time-zone';
import { DAILY_METRICS } from '../../config/daily-metrics';
import type {
  AudienceGroup,
  AudienceRow,
  ChannelDemographics,
  MetaAccess,
} from '../../types/analytics';
import { sumDailyNumbers } from './daily-numbers';
import { checkMetaAccess, type MetaAccessIntegration } from './meta-access';

const SPLIT_KEYS = DAILY_METRICS.map(({ key }) => key).filter((key) => key.includes('.'));
const GROUP_KEYS: Record<string, Exclude<keyof AudienceGroup, 'month'>> = {
  age: 'age',
  gender: 'gender',
  age_gender: 'ageGender',
  city: 'city',
  country: 'country',
};

function asRows(value: unknown): AudienceRow[] {
  return Array.isArray(value)
    ? (value as AudienceRow[]).filter(
        (row) => typeof row?.key === 'string' && typeof row.value === 'number'
      )
    : [];
}

function emptyGroup(month: Date): AudienceGroup {
  return {
    month: month.toISOString().slice(0, 10),
    age: [],
    gender: [],
    ageGender: [],
    city: [],
    country: [],
  };
}

/** The newest saved audience of each channel. The ids must come from a scoped lookup. */
export async function loadDemographics(
  integrationIds: string[]
): Promise<Map<string, Omit<ChannelDemographics, 'last30Days'>>> {
  const byChannel = new Map<string, Omit<ChannelDemographics, 'last30Days'>>();
  if (integrationIds.length === 0) return byChannel;

  const snapshots = await prisma.socialAudienceSnapshot.findMany({
    where: { integrationId: { in: integrationIds } },
    orderBy: { month: 'desc' },
    // One newest row per group and breakdown; early in a month some may still be last month's.
    distinct: ['integrationId', 'kind', 'breakdown'],
    select: { integrationId: true, month: true, kind: true, breakdown: true, rows: true },
  });
  for (const row of snapshots) {
    const key = GROUP_KEYS[row.breakdown];
    if (!key || (row.kind !== 'follower' && row.kind !== 'engaged')) continue;
    const known = byChannel.get(row.integrationId) ?? { follower: null, engaged: null };
    const group = known[row.kind] ?? emptyGroup(row.month);
    group[key] = asRows(row.rows);
    known[row.kind] = group;
    byChannel.set(row.integrationId, known);
  }
  return byChannel;
}

/** Audience details and the state of the Meta permission, for the channels of one page. */
export async function channelAudiences(
  organizationId: string,
  integrations: MetaAccessIntegration[]
): Promise<Map<string, { demographics: ChannelDemographics | null; access: MetaAccess }>> {
  const channels = integrations.filter(({ providerIdentifier }) =>
    ['facebook', 'instagram'].includes(providerIdentifier)
  );
  if (channels.length === 0) return new Map();

  const instagram = channels
    .filter(({ providerIdentifier }) => providerIdentifier === 'instagram')
    .map(({ id }) => id);
  const window = lastDays(30, await orgTimeZone(organizationId));
  const [people, splits, access] = await Promise.all([
    loadDemographics(instagram),
    sumDailyNumbers(instagram, { gte: window.from, lte: window.to }, SPLIT_KEYS),
    Promise.all(channels.map((channel) => checkMetaAccess(channel))),
  ]);

  return new Map(
    channels.map((channel, index) => {
      const known = people.get(channel.id);
      const last30Days = splits.get(channel.id);
      const demographics =
        known || last30Days
          ? {
              follower: known?.follower ?? null,
              engaged: known?.engaged ?? null,
              last30Days: last30Days ?? {},
            }
          : null;
      return [channel.id, { demographics, access: access[index] }];
    })
  );
}
