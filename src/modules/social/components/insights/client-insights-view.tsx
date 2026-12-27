'use client';

import { dayRangeLabel } from '@/shared/lib/day-label';
import { MAIN_DAILY_METRICS } from '../../config/daily-metrics';
import { dailyStats } from '../../lib/daily-stats';
import type { ClientInsights, InsightsResponse } from '../../types/insights';
import { count, money, pct, times, useGrowth, type Overview } from '../growth/growth-api';
import { Empty, ErrorLine } from '../growth/growth-ui';
import { MoreNumbers, SourceSection, StatGrid, savedFromText } from './source-section';

const PROVIDER_LABELS: Record<string, string> = { instagram: 'Instagram', facebook: 'Facebook' };

/** Google Ads numbers are not stored, so they are read live, and only when an account is linked. */
function GoogleAdsNumbers({
  range,
  currency,
  accounts,
}: {
  range: InsightsResponse['range'];
  currency: string | null;
  accounts: number;
}) {
  const query = new URLSearchParams({ preset: 'custom', from: range.from, to: range.to });
  const { data, error, isLoading } = useGrowth<Overview>(`/overview?${query}`);
  if (error) return <ErrorLine error={error.message} />;
  if (isLoading || !data) return <Empty>Loading Google Ads…</Empty>;
  if (data.googleError) return <ErrorLine error={data.googleError} />;
  return (
    <StatGrid
      items={[
        {
          label: 'Spend',
          value: money(data.totals.googleSpend, currency ?? 'INR'),
          note: accounts > 1 ? 'First linked account only' : 'Read live',
        },
        { label: 'Conversions', value: count(data.totals.googleConversions) },
      ]}
    />
  );
}

/** All six sources of one client. */
export function ClientInsightsView({
  client,
  range,
}: {
  client: ClientInsights;
  range: InsightsResponse['range'];
}) {
  const { metaAds, googleAds, social, shopify, website, blogs } = client;
  const currency = metaAds.currency ?? 'INR';

  return (
    <div className="space-y-4">
      <SourceSection sourceKey="metaAds" source={metaAds} clientId={client.id}>
        <StatGrid
          items={[
            {
              label: 'Spend',
              value: money(metaAds.spend, currency),
              note:
                metaAds.accounts.length > 1 && !metaAds.currency
                  ? 'Different currencies, see below'
                  : null,
            },
            { label: 'Leads', value: count(metaAds.leads), note: 'Reported by Meta' },
            { label: 'Purchases', value: count(metaAds.purchases) },
            { label: 'ROAS', value: times(metaAds.roas), note: 'Purchase value ÷ spend' },
            {
              label: 'Clicks',
              value: count(metaAds.clicks),
              note: `CTR ${pct(metaAds.clicks, metaAds.impressions)}`,
            },
            { label: 'Impressions', value: count(metaAds.impressions) },
          ]}
        />
        {metaAds.accounts.length > 1 && (
          <ul className="text-muted-foreground space-y-1 text-sm">
            {metaAds.accounts.map((a) => (
              <li key={a.id} className="break-words">
                <span className="text-foreground font-medium">{a.name}</span>:{' '}
                {money(a.spend, a.currency)} spend, {count(a.leads)} leads, {count(a.purchases)}{' '}
                purchases
              </li>
            ))}
          </ul>
        )}
      </SourceSection>

      <SourceSection sourceKey="googleAds" source={googleAds} clientId={client.id}>
        {googleAds.state === 'ok' ? (
          <GoogleAdsNumbers
            range={range}
            currency={googleAds.currency}
            accounts={googleAds.accounts}
          />
        ) : null}
      </SourceSection>

      <SourceSection sourceKey="social" source={social} clientId={client.id}>
        <div className="space-y-3">
          {social.channels.map((c) => {
            const [best, ...more] = dailyStats(c.daily, MAIN_DAILY_METRICS);
            return (
              <div key={c.id} className="space-y-1.5">
                <p className="text-sm font-medium break-words">
                  {c.name}{' '}
                  <span className="text-muted-foreground font-normal">
                    {PROVIDER_LABELS[c.provider] ?? c.provider}
                    {c.needsReconnect ? ' · reconnect needed' : ''}
                    {c.savedFrom && c.savedFrom !== social.savedFrom
                      ? ` · ${savedFromText(c.savedFrom)}`
                      : ''}
                  </span>
                </p>
                <StatGrid
                  items={[
                    { label: 'Followers', value: count(c.followers), note: 'Latest saved' },
                    { label: 'Reach', value: count(c.reach), note: 'Daily reach added up' },
                    { label: 'Impressions', value: count(c.impressions) },
                    { label: 'Profile views', value: count(c.profileViews) },
                    { label: 'Website clicks', value: count(c.websiteClicks) },
                    ...(best ? [best] : []),
                  ]}
                />
                <MoreNumbers items={more} />
              </div>
            );
          })}
        </div>
      </SourceSection>

      <SourceSection sourceKey="shopify" source={shopify} clientId={client.id}>
        <StatGrid
          items={[
            { label: 'Sales', value: money(shopify.sales, shopify.currency ?? 'INR') },
            { label: 'Orders', value: count(shopify.orders) },
            { label: 'Average order', value: money(shopify.aov, shopify.currency ?? 'INR') },
            {
              label: 'Sessions',
              value: count(shopify.sessions),
              note:
                shopify.sessions == null && shopify.orders != null
                  ? 'Not shared by the store'
                  : null,
            },
          ]}
        />
      </SourceSection>

      <SourceSection sourceKey="website" source={website} clientId={client.id}>
        <StatGrid
          items={[
            { label: 'Sessions', value: count(website.sessions) },
            { label: 'Users', value: count(website.users), note: 'Daily users added up' },
            { label: 'New users', value: count(website.newUsers) },
            {
              label: 'Engaged sessions',
              value: count(website.engagedSessions),
              note: `${pct(website.engagedSessions, website.sessions)} of sessions`,
            },
            { label: 'Purchases', value: count(website.purchases) },
            { label: 'Revenue', value: money(website.revenue, website.currency ?? 'INR') },
          ]}
        />
        {website.last30Days && (
          <p className="text-muted-foreground text-sm break-words">
            {dayRangeLabel(website.last30Days.from, website.last30Days.to)}:{' '}
            <span className="text-foreground font-medium">
              {count(website.last30Days.formLeads)} form leads
            </span>
            {website.last30Days.topPages.length > 0 && (
              <>
                {' '}
                · top pages{' '}
                {website.last30Days.topPages
                  .map((p) => `${p.path} (${count(p.views)} views)`)
                  .join(', ')}
              </>
            )}
          </p>
        )}
      </SourceSection>

      <SourceSection sourceKey="blogs" source={blogs} clientId={client.id}>
        {blogs.state === 'ok' ? (
          <>
            <StatGrid
              items={[
                {
                  label: 'Published',
                  value: count(blogs.publishedInRange),
                  note: 'In these dates',
                },
                { label: 'Published in total', value: count(blogs.published) },
                { label: 'Approved', value: count(blogs.approved), note: 'Ready to publish' },
                { label: 'Drafts', value: count(blogs.drafts) },
                { label: 'Ideas', value: count(blogs.ideas) },
              ]}
            />
            {blogs.lastPublished && (
              <p className="text-muted-foreground text-sm break-words">
                Last published:{' '}
                {blogs.lastPublished.url && /^https?:\/\//.test(blogs.lastPublished.url) ? (
                  <a
                    href={blogs.lastPublished.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-foreground underline"
                  >
                    {blogs.lastPublished.title}
                  </a>
                ) : (
                  <span className="text-foreground">{blogs.lastPublished.title}</span>
                )}
              </p>
            )}
          </>
        ) : null}
      </SourceSection>
    </div>
  );
}
