import { dayRangeLabel } from '@/shared/lib/day-label';
import { formatMoneyParts } from '@/modules/social/lib/money-parts';
import { oldNumbersText } from '@/modules/social/lib/saved-info';
import {
  portalAdsService,
  type PortalAdsCampaign,
} from '@/modules/social/server/portal/portal-ads.service';
import { orgTimeZone } from '@/shared/server/org-time-zone';

/** Exported for its test. */
export function CampaignTable({
  rows,
  showSpend,
}: {
  rows: PortalAdsCampaign[];
  showSpend: boolean;
}) {
  const nf = new Intl.NumberFormat('en-IN');
  // Google gives one number for all results.
  const hasPurchases = rows.some((row) => row.purchases !== null);
  if (rows.length === 0) {
    return (
      <div className="border-border bg-surface text-muted-foreground rounded-xl border p-8 text-center">
        No campaign numbers for these dates yet.
      </div>
    );
  }
  return (
    <>
      <ul className="divide-border border-border bg-surface divide-y overflow-hidden rounded-xl border sm:hidden">
        {rows.map((row, i) => (
          <li key={`${row.name}-${i}`} className="space-y-2 px-4 py-3">
            <p className="text-foreground text-sm font-medium">{row.name}</p>
            <dl className="text-muted-foreground grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              {showSpend && row.spend != null ? (
                <>
                  <dt>Spent</dt>
                  <dd className="text-foreground text-right tabular-nums">
                    {formatMoneyParts([{ currency: row.currency, amount: row.spend }])}
                  </dd>
                </>
              ) : null}
              <dt>Times shown</dt>
              <dd className="text-foreground text-right tabular-nums">
                {nf.format(row.impressions)}
              </dd>
              <dt>Clicks</dt>
              <dd className="text-foreground text-right tabular-nums">{nf.format(row.clicks)}</dd>
              <dt>{hasPurchases ? 'Leads' : 'Results'}</dt>
              <dd className="text-foreground text-right tabular-nums">{nf.format(row.leads)}</dd>
              {hasPurchases ? (
                <>
                  <dt>Purchases</dt>
                  <dd className="text-foreground text-right tabular-nums">
                    {nf.format(row.purchases ?? 0)}
                  </dd>
                </>
              ) : null}
            </dl>
          </li>
        ))}
      </ul>
      <div className="border-border bg-surface hidden overflow-hidden rounded-xl border sm:block">
        <table className="w-full text-left text-sm">
          <thead className="border-border bg-surface-muted text-muted-foreground border-b text-xs">
            <tr>
              <th className="px-4 py-3 font-medium">Campaign</th>
              {showSpend ? <th className="px-4 py-3 font-medium">Spent</th> : null}
              <th className="px-4 py-3 font-medium">Times shown</th>
              <th className="px-4 py-3 font-medium">Clicks</th>
              <th className="px-4 py-3 font-medium">{hasPurchases ? 'Leads' : 'Results'}</th>
              {hasPurchases ? <th className="px-4 py-3 font-medium">Purchases</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={`${row.name}-${i}`} className="border-border border-b last:border-0">
                <td className="text-foreground px-4 py-3 font-medium">{row.name}</td>
                {showSpend && row.spend != null ? (
                  <td className="px-4 py-3">
                    {formatMoneyParts([{ currency: row.currency, amount: row.spend }])}
                  </td>
                ) : null}
                <td className="px-4 py-3">{nf.format(row.impressions)}</td>
                <td className="px-4 py-3">{nf.format(row.clicks)}</td>
                <td className="px-4 py-3">{nf.format(row.leads)}</td>
                {hasPurchases ? (
                  <td className="px-4 py-3">{nf.format(row.purchases ?? 0)}</td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export async function PortalAdsPanel({
  organizationId,
  customerId,
}: {
  organizationId: string;
  customerId: string;
}) {
  const ads = await portalAdsService.summary({ organizationId, customerId });
  const old = oldNumbersText('Google Ads', ads.google.readAt, await orgTimeZone(organizationId));
  const nf = new Intl.NumberFormat('en-IN');
  const orDash = (value: number | null) => (value == null ? '—' : nf.format(value));
  const metaCurrency = ads.meta.accounts[0]?.currency ?? 'INR';
  const googleCurrency = ads.google.accounts[0]?.currency ?? metaCurrency;
  const metaMoney = new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: metaCurrency,
    maximumFractionDigits: 0,
  });
  const googleMoney = new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: googleCurrency,
    maximumFractionDigits: 0,
  });

  return (
    <>
      <div className="mb-8">
        <h2 className="text-2xl font-bold">Your ads</h2>
        <p className="text-muted-foreground mt-1">
          Last 30 days ({dayRangeLabel(ads.since, ads.until)}). Only your accounts.
        </p>
      </div>

      {ads.meta.accounts.length === 0 && ads.google.accounts.length === 0 ? (
        <div className="border-border bg-surface text-muted-foreground rounded-xl border p-12 text-center">
          No ad accounts are linked to your brand yet.
        </div>
      ) : (
        <div className="space-y-10">
          {ads.meta.accounts.length > 0 ? (
            <section>
              <p className="text-foreground mb-3 text-sm font-medium">
                Meta · {ads.meta.accounts.map((a) => a.name).join(', ')}
              </p>
              {ads.meta.incomplete ? (
                <div className="border-warning/40 bg-warning/10 text-warning mb-4 rounded-lg border p-3 text-sm">
                  Not all Meta numbers for these dates are here yet. Please look again later.
                </div>
              ) : null}
              <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {ads.showSpend ? (
                  <div className="border-border bg-surface rounded-xl border p-6 shadow-sm">
                    <div className="text-muted-foreground mb-1 text-sm font-medium">Spent</div>
                    <div className="text-foreground text-3xl font-bold">
                      {formatMoneyParts(ads.meta.spendParts) || '—'}
                    </div>
                  </div>
                ) : null}
                <div className="border-border bg-surface rounded-xl border p-6 shadow-sm">
                  <div className="text-muted-foreground mb-1 text-sm font-medium">Times shown</div>
                  <div className="text-foreground text-3xl font-bold">
                    {orDash(ads.meta.impressions)}
                  </div>
                </div>
                <div className="border-border bg-surface rounded-xl border p-6 shadow-sm">
                  <div className="text-muted-foreground mb-1 text-sm font-medium">Clicks</div>
                  <div className="text-foreground text-3xl font-bold">
                    {orDash(ads.meta.clicks)}
                  </div>
                </div>
                <div className="border-border bg-surface rounded-xl border p-6 shadow-sm">
                  <div className="text-muted-foreground mb-1 text-sm font-medium">Leads</div>
                  <div className="text-foreground text-3xl font-bold">{orDash(ads.meta.leads)}</div>
                  {ads.meta.costPerLead != null ? (
                    <div className="text-muted-foreground mt-1 text-xs">
                      {metaMoney.format(ads.meta.costPerLead)} per lead
                    </div>
                  ) : null}
                </div>
                {ads.meta.purchases ? (
                  <div className="border-border bg-surface rounded-xl border p-6 shadow-sm">
                    <div className="text-muted-foreground mb-1 text-sm font-medium">Purchases</div>
                    <div className="text-foreground text-3xl font-bold">
                      {nf.format(ads.meta.purchases)}
                    </div>
                    {ads.showSpend && ads.meta.spend != null ? (
                      <div className="text-muted-foreground mt-1 text-xs">
                        {metaMoney.format(ads.meta.spend / ads.meta.purchases)} per purchase
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
              {ads.meta.impressions == null ? null : (
                <>
                  <h3 className="text-foreground mb-3 text-lg font-semibold">Top Meta campaigns</h3>
                  <CampaignTable rows={ads.meta.campaigns} showSpend={ads.showSpend} />
                </>
              )}
            </section>
          ) : null}

          {ads.google.accounts.length > 0 ? (
            <section>
              <p className="text-foreground mb-3 text-sm font-medium">
                Google Ads · {ads.google.accounts.map((a) => a.name).join(', ')}
              </p>
              {old ? <p className="text-foreground mb-4 text-sm">{old}</p> : null}
              {ads.google.error ? (
                <div className="border-warning/40 bg-warning/10 text-warning mb-4 rounded-lg border p-3 text-sm">
                  Not all Google Ads numbers for these dates are here yet. Please look again later.
                </div>
              ) : null}
              <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {ads.showSpend && ads.google.spend != null ? (
                  <div className="border-border bg-surface rounded-xl border p-6 shadow-sm">
                    <div className="text-muted-foreground mb-1 text-sm font-medium">Spent</div>
                    <div className="text-foreground text-3xl font-bold">
                      {googleMoney.format(ads.google.spend)}
                    </div>
                  </div>
                ) : null}
                <div className="border-border bg-surface rounded-xl border p-6 shadow-sm">
                  <div className="text-muted-foreground mb-1 text-sm font-medium">Times shown</div>
                  <div className="text-foreground text-3xl font-bold">
                    {orDash(ads.google.impressions)}
                  </div>
                </div>
                <div className="border-border bg-surface rounded-xl border p-6 shadow-sm">
                  <div className="text-muted-foreground mb-1 text-sm font-medium">Clicks</div>
                  <div className="text-foreground text-3xl font-bold">
                    {orDash(ads.google.clicks)}
                  </div>
                </div>
                <div className="border-border bg-surface rounded-xl border p-6 shadow-sm">
                  <div className="text-muted-foreground mb-1 text-sm font-medium">Results</div>
                  <div className="text-foreground text-3xl font-bold">
                    {orDash(ads.google.conversions)}
                  </div>
                </div>
              </div>
              {ads.google.error ? null : (
                <>
                  <h3 className="text-foreground mb-3 text-lg font-semibold">
                    Top Google campaigns
                  </h3>
                  <CampaignTable rows={ads.google.campaigns} showSpend={ads.showSpend} />
                </>
              )}
            </section>
          ) : null}
        </div>
      )}
    </>
  );
}
