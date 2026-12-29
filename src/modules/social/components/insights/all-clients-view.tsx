'use client';

import type { ClientInsights, InsightSourceKey } from '../../types/insights';
import {
  SOURCE_DETAILS,
  isSourceExpected,
  sourceFix,
  sourceLabel,
  INSIGHT_SOURCES,
} from '../../lib/insights';
import { count, money, times } from '../growth/growth-api';
import { Panel } from '../growth/growth-ui';
import { SourceLinkButton } from './source-link-button';
import { StatePill, savedFromText, syncedText } from './source-section';

interface Column {
  label: string;
  value: (client: ClientInsights) => string;
}

/** Adds up what is known over a client's channels; a dash when none has the number. */
function channelSum(
  client: ClientInsights,
  key: 'followers' | 'reach' | 'impressions' | 'websiteClicks'
): string {
  const known = client.social.channels.map((c) => c[key]).filter((v): v is number => v != null);
  return count(known.length ? known.reduce((a, b) => a + b, 0) : null);
}

function metaMoney(client: ClientInsights): string {
  const { currency, spend, accounts } = client.metaAds;
  if (currency) return money(spend, currency);
  return accounts.length
    ? accounts.map((a) => money(a.spend, a.currency)).join(' + ')
    : money(null);
}

const COLUMNS: Record<InsightSourceKey, Column[]> = {
  metaAds: [
    { label: 'Spend', value: metaMoney },
    { label: 'Leads (Meta)', value: (c) => count(c.metaAds.leads) },
    { label: 'Purchases', value: (c) => count(c.metaAds.purchases) },
    { label: 'ROAS', value: (c) => times(c.metaAds.roas) },
    { label: 'Clicks', value: (c) => count(c.metaAds.clicks) },
  ],
  // The Google Ads numbers of a client come with its own view; the list says if it is linked.
  googleAds: [{ label: 'Linked accounts', value: (c) => count(c.googleAds.accounts) }],
  social: [
    { label: 'Followers', value: (c) => channelSum(c, 'followers') },
    { label: 'Reach (daily, all pages added up)', value: (c) => channelSum(c, 'reach') },
    { label: 'Impressions', value: (c) => channelSum(c, 'impressions') },
    { label: 'Website clicks', value: (c) => channelSum(c, 'websiteClicks') },
  ],
  shopify: [
    { label: 'Sales', value: (c) => money(c.shopify.sales, c.shopify.currency ?? 'INR') },
    { label: 'Orders', value: (c) => count(c.shopify.orders) },
    { label: 'Average order', value: (c) => money(c.shopify.aov, c.shopify.currency ?? 'INR') },
    { label: 'Sessions', value: (c) => count(c.shopify.sessions) },
  ],
  website: [
    { label: 'Sessions', value: (c) => count(c.website.sessions) },
    { label: 'Users (daily, added up)', value: (c) => count(c.website.users) },
    { label: 'Purchases', value: (c) => count(c.website.purchases) },
    { label: 'Revenue', value: (c) => money(c.website.revenue, c.website.currency ?? 'INR') },
  ],
  blogs: [
    { label: 'Published in these dates', value: (c) => count(c.blogs.publishedInRange) },
    { label: 'Published in total', value: (c) => count(c.blogs.published) },
    { label: 'Approved', value: (c) => count(c.blogs.approved) },
    { label: 'Drafts', value: (c) => count(c.blogs.drafts) },
  ],
};

function SourceTable({
  sourceKey,
  clients,
}: {
  sourceKey: InsightSourceKey;
  clients: ClientInsights[];
}) {
  const columns = COLUMNS[sourceKey];
  return (
    <Panel title={sourceLabel(sourceKey)}>
      <div className="border-border overflow-x-auto rounded-lg border">
        <table className="w-full min-w-160 text-sm tabular-nums">
          <thead className="text-muted-foreground text-xs">
            <tr className="border-border border-b">
              {['Client', 'Status', ...columns.map((c) => c.label), ''].map((label) => (
                <th key={label || 'action'} className="px-3 py-2 text-left font-medium">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {clients.map((client) => {
              const source = client[sourceKey];
              const fix = source.state === 'error' || source.state === 'not_connected';
              // A lead or website client without a store is fine as it is.
              const optional =
                source.state === 'not_connected' && !isSourceExpected(client, sourceKey);
              const synced = syncedText(source.lastSyncedAt);
              return (
                <tr key={client.id} className="border-border border-b align-top last:border-0">
                  <td className="px-3 py-2 font-medium">{client.name}</td>
                  <td className="max-w-64 px-3 py-2">
                    <StatePill source={source} sourceKey={sourceKey} />
                    {source.state === 'error' && source.reason && (
                      <p className="text-danger mt-1 text-xs break-words">{source.reason}</p>
                    )}
                    {source.state === 'no_data' && sourceKey !== 'blogs' && (
                      <p className="text-muted-foreground mt-1 text-xs">{source.reason}</p>
                    )}
                    {synced && <p className="text-muted-foreground mt-1 text-xs">{synced}</p>}
                    {source.savedFrom && (
                      <p className="mt-1 text-xs">{savedFromText(source.savedFrom)}</p>
                    )}
                  </td>
                  {columns.map((column) => (
                    <td key={column.label} className="px-3 py-2">
                      {column.value(client)}
                    </td>
                  ))}
                  <td className="px-3 py-2">
                    {optional ? (
                      <span className="text-muted-foreground text-xs">Not needed</span>
                    ) : (
                      <SourceLinkButton
                        link={fix ? sourceFix(sourceKey, source.state) : SOURCE_DETAILS[sourceKey]}
                        clientId={client.id}
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

/** "All clients": one table per source, one row per client. */
export function AllClientsView({ clients }: { clients: ClientInsights[] }) {
  return (
    <div className="space-y-4">
      {INSIGHT_SOURCES.map(({ key }) => (
        <SourceTable key={key} sourceKey={key} clients={clients} />
      ))}
    </div>
  );
}
