'use client';

import { RefreshCw } from 'lucide-react';
import { useContext, useEffect, useState } from 'react';
import { useSWRConfig } from 'swr';
import { Button } from '@/shared/components/ui/button';
import { Card } from '@/shared/components/ui/card';
import {
  ADS_DATE_PRESETS,
  ADS_DEFAULT_DATE_PRESET,
  adsPresetDays,
  type AdsDatePreset,
} from '../../config/ads';
import { downloadAdsCsv } from '../../lib/ads-csv';
import { ClientScopeContext } from '../../hooks/use-client-scope';
import type { AdsAdItem, AdsAdSetItem, AdsCampaignItem } from '../../types/ads';
import type { AdsWriteKind } from '../../hooks/use-ads';
import { savedNoteProps } from '../../hooks/use-saved';
import {
  assignGoogleAdsAccount,
  disconnectGoogleAds,
  GOOGLE_ADS_ACCOUNTS_API_ROUTE,
  isGoogleAdsReportOf,
  startGoogleAdsConnect,
  syncGoogleAdsAccounts,
  useGoogleAdsOverview,
  useGoogleAdsStatus,
} from '../../hooks/use-google-ads';
import type { AdsTotals } from '../../types/ads';
import type { GoogleAdsOverview } from '../../types/google-ads';
import { useWorkspaceRole } from '../shell/workspace-role-context';
import { AdsChangeDialog, type AdsChange, type AdsChangeRunner } from './ads-change-dialog';
import { AdsChangeLog } from './ads-change-log';
import { GOOGLE_ADS_TABS, GoogleAdsReportTab, type GoogleAdsTab } from './google-ads-reports';
import { count, GoogleAdsTable, money, NameCell, StatusPill } from './google-ads-table';
import { SavedNote } from './saved-note';

function GoogleMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden>
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="border-border bg-surface rounded-xl border p-3.5 shadow-sm">
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className="text-foreground mt-1 text-lg font-semibold">{value}</p>
    </div>
  );
}

const orDash = (value: number | null, show: (value: number) => string) =>
  value === null ? '–' : show(value);

type AnyTotals = { [K in keyof AdsTotals]: AdsTotals[K] | null };

function Totals({ totals, currency }: { totals: AnyTotals; currency: string }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      <Stat label="Spend" value={orDash(totals.spend, (value) => money(value, currency))} />
      <Stat label="Impressions" value={orDash(totals.impressions, count)} />
      <Stat label="Clicks" value={orDash(totals.clicks, count)} />
      <Stat label="CTR" value={orDash(totals.ctr, (value) => `${value.toFixed(2)}%`)} />
      <Stat label="Avg. CPC" value={orDash(totals.cpc, (value) => money(value, currency))} />
      <Stat label="Conversions" value={orDash(totals.leads, (value) => value.toFixed(1))} />
    </div>
  );
}

function DailySpend({ daily, currency }: { daily: GoogleAdsOverview['daily']; currency: string }) {
  if (daily.length === 0) return null;
  const max = Math.max(...daily.map((point) => point.spend), 0);
  return (
    <Card className="space-y-2">
      <h3 className="text-foreground text-sm font-semibold">Daily spend</h3>
      <div className="flex h-28 items-end gap-0.5">
        {daily.map((point) => (
          <div
            key={point.date}
            title={`${point.date}: ${money(point.spend, currency)} · ${point.clicks} clicks`}
            className="min-h-px flex-1 rounded-t bg-[#4285F4]"
            style={{ height: `${max > 0 ? (point.spend / max) * 100 : 0}%` }}
          />
        ))}
      </div>
    </Card>
  );
}

interface TableRow {
  id: string;
  name: string;
  sub?: string | null;
  status: string;
  spend: number;
  leads: number;
  costPerLead: number | null;
  clicks?: number;
  /** The daily budget when this campaign has one of its own: only that one can be changed here. */
  ownBudget?: number | null;
}

const LEVELS = {
  campaign: 'Campaigns',
  adset: 'Ad groups',
  ad: 'Ads',
};

function EntityTable({
  kind,
  rows,
  currency,
  onSelect,
  onChange,
}: {
  kind: AdsWriteKind;
  rows: TableRow[];
  currency: string;
  onSelect: (id: string) => void;
  /** Only for admins. */
  onChange?: (change: AdsChange) => void;
}) {
  const actions = (row: TableRow) => (
    <span className="inline-flex gap-1">
      {(row.status === 'ACTIVE' || row.status === 'PAUSED') && (
        <Button
          size="sm"
          variant="secondary"
          onClick={() =>
            onChange?.({
              type: 'status',
              kind,
              ids: [row.id],
              names: [row.name],
              status: row.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE',
            })
          }
        >
          {row.status === 'ACTIVE' ? 'Pause' : 'Turn on'}
        </Button>
      )}
      {row.ownBudget ? (
        <Button
          size="sm"
          variant="secondary"
          onClick={() =>
            onChange?.({
              type: 'budget',
              kind: 'campaign',
              id: row.id,
              name: row.name,
              current: row.ownBudget!,
            })
          }
        >
          Budget
        </Button>
      ) : null}
    </span>
  );
  return (
    <GoogleAdsTable
      title={LEVELS[kind]}
      rows={rows}
      rowKey={(row) => row.id}
      columns={[
        {
          label: 'Name',
          text: true,
          cell: (row) => (
            <NameCell name={row.name} sub={row.sub} onClick={() => onSelect(row.id)} />
          ),
        },
        { label: 'Status', text: true, cell: (row) => <StatusPill status={row.status} /> },
        { label: 'Spend', cell: (row) => money(row.spend, currency) },
        { label: 'Clicks', cell: (row) => (row.clicks === undefined ? '–' : count(row.clicks)) },
        { label: 'Conv.', cell: (row) => row.leads.toFixed(1) },
        {
          label: 'Cost / conv.',
          cell: (row) => (row.costPerLead === null ? '–' : money(row.costPerLead, currency)),
        },
        ...(onChange ? [{ label: 'Action', cell: actions }] : []),
      ]}
    />
  );
}

function GoogleOverviewBody({
  data,
  onSelectCampaign,
  onSelectAdGroup,
  onSelectAd,
  onChange,
}: {
  data: GoogleAdsOverview;
  onSelectCampaign: (campaign: AdsCampaignItem) => void;
  onSelectAdGroup: (adset: AdsAdSetItem) => void;
  onSelectAd: (ad: AdsAdItem) => void;
  onChange?: (change: AdsChange) => void;
}) {
  return (
    <>
      <Totals totals={data.totals} currency={data.account.currency} />
      <DailySpend daily={data.daily} currency={data.account.currency} />
      <EntityTable
        kind="campaign"
        onChange={onChange}
        currency={data.account.currency}
        onSelect={(id) => {
          const campaign = data.campaigns.find((item) => item.id === id);
          if (campaign) onSelectCampaign(campaign);
        }}
        rows={data.campaigns.map((campaign) => ({
          id: campaign.id,
          name: campaign.name,
          sub: [
            campaign.objective,
            campaign.budgetLabel,
            campaign.sharedBudget ? 'shared budget' : null,
          ]
            .filter(Boolean)
            .join(' · '),
          ownBudget: campaign.sharedBudget === false ? campaign.budgetAmount : null,
          status: campaign.status,
          spend: campaign.spend,
          clicks: campaign.clicks,
          leads: campaign.leads,
          costPerLead: campaign.costPerLead,
        }))}
      />
      <EntityTable
        kind="adset"
        onChange={onChange}
        currency={data.account.currency}
        onSelect={(id) => {
          const adset = data.adGroups.find((item) => item.id === id);
          if (adset) onSelectAdGroup(adset);
        }}
        rows={data.adGroups.map((group) => ({
          id: group.id,
          name: group.name,
          sub: group.campaignName,
          status: group.status,
          spend: group.spend,
          leads: group.leads,
          costPerLead: group.costPerLead,
        }))}
      />
      <EntityTable
        kind="ad"
        onChange={onChange}
        currency={data.account.currency}
        onSelect={(id) => {
          const ad = data.ads.find((item) => item.id === id);
          if (ad) onSelectAd(ad);
        }}
        rows={data.ads.map((ad) => ({
          id: ad.id,
          name: ad.name,
          sub: ad.adsetName,
          status: ad.status,
          spend: ad.spend,
          clicks: ad.clicks,
          leads: ad.leads,
          costPerLead: ad.costPerLead,
        }))}
      />
    </>
  );
}

export function GoogleAdsPanel() {
  const status = useGoogleAdsStatus();
  const clientScope = useContext(ClientScopeContext);
  const [selected, setSelected] = useState<string | null>(null);
  const [datePreset, setDatePreset] = useState<AdsDatePreset>(ADS_DEFAULT_DATE_PRESET);
  const [since, setSince] = useState('');
  const [until, setUntil] = useState('');
  const [detail, setDetail] = useState<
    | { kind: 'campaign'; campaign: AdsCampaignItem }
    | { kind: 'adset'; adset: AdsAdSetItem }
    | { kind: 'ad'; ad: AdsAdItem }
    | null
  >(null);
  // Members with "View ads" only look: connecting, syncing and assigning stay with admins.
  const { canManageCampaigns: isAdmin } = useWorkspaceRole();
  const [tab, setTab] = useState<'overview' | 'log' | GoogleAdsTab>('overview');
  const [change, setChange] = useState<AdsChange | null>(null);
  const [changing, setChanging] = useState(false);
  const { mutate } = useSWRConfig();
  const [busy, setBusy] = useState<'connect' | 'sync' | 'disconnect' | null>(null);
  const [message, setMessage] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);

  // The OAuth callback redirects back with ?googleAds=connected or ?error=…
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const error = params.get('error');
    if (error) setMessage({ kind: 'error', text: error });
    else if (params.get('googleAds') === 'connected') {
      setMessage({ kind: 'ok', text: 'Google Ads connected.' });
    }
  }, []);

  const accounts = status.data?.accounts ?? [];
  const accountId =
    selected && accounts.some((account) => account.id === selected)
      ? selected
      : (accounts[0]?.id ?? null);
  const customRangeReady = Boolean(since && until && since <= until);
  const dateQuery = customRangeReady
    ? { mode: 'range' as const, since, until }
    : { mode: 'preset' as const, datePreset };
  const overview = useGoogleAdsOverview(accountId, dateQuery);
  const connection = status.data?.connection;

  async function run(kind: 'connect' | 'sync' | 'disconnect', action: () => Promise<void>) {
    setMessage(null);
    setBusy(kind);
    try {
      await action();
    } catch (failure) {
      setMessage({
        kind: 'error',
        text: failure instanceof Error ? failure.message : 'Something went wrong',
      });
    } finally {
      setBusy(null);
    }
  }

  /** One change at a time; its result stays on the page when the dialog is closed meanwhile. */
  const runChange: AdsChangeRunner = async (work) => {
    if (changing) throw new Error('Another change is still running. Wait a moment.');
    setChanging(true);
    setMessage(null);
    try {
      setMessage({ kind: 'ok', text: await work() });
    } catch (failure) {
      setMessage({
        kind: 'error',
        text: failure instanceof Error ? failure.message : 'Could not make this change',
      });
      throw failure;
    } finally {
      setChanging(false);
      // Also after a failure: it may be in place, or Google has another value than this page.
      overview.reload();
      void mutate(
        (key) =>
          Array.isArray(key) &&
          key[0] === `${GOOGLE_ADS_ACCOUNTS_API_ROUTE}/${accountId}/change-log`
      );
      // The extra tables: the open one is read again now, the others when they are opened.
      if (accountId) void mutate(isGoogleAdsReportOf(accountId), undefined);
    }
  };

  const sync = () =>
    run('sync', async () => {
      await syncGoogleAdsAccounts();
      await status.mutate();
      await overview.mutate();
    });

  const disconnect = () => {
    if (!window.confirm('Disconnect Google Ads? Synced accounts will be removed from Podo.'))
      return;
    return run('disconnect', async () => {
      await disconnectGoogleAds();
      setSelected(null);
      await status.mutate();
    });
  };

  async function assign(clientId: string | null) {
    if (!accountId) return;
    await run('sync', async () => {
      await assignGoogleAdsAccount(accountId, clientId);
      await status.mutate();
    });
  }

  if (status.isLoading) {
    return <p className="text-muted-foreground p-6 text-sm">Loading Google Ads…</p>;
  }
  if (status.error) {
    return <p className="text-danger p-6 text-sm">{status.error.message}</p>;
  }

  const current = accounts.find((account) => account.id === accountId);

  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white shadow-sm ring-1 ring-[#E8EAED]">
              <GoogleMark className="size-5" />
            </span>
            <div className="min-w-0">
              <h2 className="text-foreground text-base font-semibold tracking-tight">Google Ads</h2>
              <p className="text-muted-foreground mt-0.5 text-sm">
                {!connection?.connected
                  ? isAdmin
                    ? 'Google Ads is not connected yet. Connect your Google Ads login to see spend, campaigns and conversions here.'
                    : 'Google Ads is not connected yet. A workspace admin can connect it.'
                  : !isAdmin
                    ? 'Spend, campaigns and conversions of this client (read-only).'
                    : `Connected as ${connection.email}. Every change here changes the real account and asks you first.`}
              </p>
            </div>
          </div>
          {!isAdmin ? null : connection?.connected ? (
            <div className="flex shrink-0 gap-2">
              <Button size="sm" variant="secondary" onClick={sync} disabled={busy !== null}>
                <RefreshCw className={`size-3.5 ${busy === 'sync' ? 'animate-spin' : ''}`} />
                Sync accounts
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="text-danger"
                onClick={disconnect}
                disabled={busy !== null}
              >
                Disconnect
              </Button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => run('connect', startGoogleAdsConnect)}
              disabled={busy !== null || connection?.configured === false}
              className="inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-lg border border-[#DADCE0] bg-white px-3.5 text-sm font-medium whitespace-nowrap text-[#3C4043] shadow-sm transition hover:bg-[#F8F9FA] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <GoogleMark className="size-4 shrink-0" />
              {busy === 'connect' ? 'Opening…' : 'Connect Google Ads'}
            </button>
          )}
        </div>

        {isAdmin && connection?.configured === false && (
          <p className="text-muted-foreground border-border bg-surface-muted rounded-xl border border-dashed px-3 py-2.5 text-sm">
            Set{' '}
            {connection.missing.map((name, index) => (
              <span key={name}>
                {index > 0 ? ', ' : ''}
                <code className="bg-surface rounded px-1.5 py-0.5 text-xs">{name}</code>
              </span>
            ))}{' '}
            in <code className="bg-surface rounded px-1.5 py-0.5 text-xs">.env</code>, then restart
            the server.
          </p>
        )}
        {connection?.lastError && (
          <p
            role="alert"
            className="border-danger/40 bg-danger/10 text-danger rounded-xl border px-3 py-2.5 text-sm"
          >
            Could not list accounts: {connection.lastError}
          </p>
        )}
        {message && (
          <p
            role={message.kind === 'error' ? 'alert' : 'status'}
            className={`rounded-xl border px-3 py-2.5 text-sm ${
              message.kind === 'error'
                ? 'border-danger/40 bg-danger/10 text-danger'
                : 'border-success/40 bg-success/10 text-success'
            }`}
          >
            {message.text}
          </p>
        )}
      </Card>

      {connection?.connected && accounts.length === 0 && !connection?.lastError && (
        <p className="text-muted-foreground border-border rounded-xl border border-dashed px-3 py-6 text-center text-sm">
          {isAdmin
            ? 'No Google Ads accounts are visible for this client scope. Use “Sync accounts”, or assign an account to this client.'
            : 'No Google Ads account is assigned to this client yet. Ask a workspace admin.'}
        </p>
      )}

      {accounts.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={accountId ?? ''}
              onChange={(event) => setSelected(event.target.value)}
              className="border-border bg-surface h-9 rounded-lg border px-3 text-sm"
              aria-label="Google Ads account"
            >
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name} ({account.id})
                </option>
              ))}
            </select>
            <div className="flex flex-wrap items-center gap-1">
              {ADS_DATE_PRESETS.map((preset) => (
                <Button
                  key={preset.value}
                  size="sm"
                  variant={
                    !customRangeReady && datePreset === preset.value ? 'primary' : 'secondary'
                  }
                  onClick={() => {
                    setDatePreset(preset.value);
                    setSince('');
                    setUntil('');
                  }}
                >
                  {preset.label}
                </Button>
              ))}
              <input
                type="date"
                value={since}
                max={until || undefined}
                onChange={(event) => setSince(event.target.value)}
                className="bg-surface border-border h-8 rounded-lg border px-2 text-xs"
                aria-label="From"
              />
              <input
                type="date"
                value={until}
                min={since || undefined}
                onChange={(event) => setUntil(event.target.value)}
                className="bg-surface border-border h-8 rounded-lg border px-2 text-xs"
                aria-label="To"
              />
              {overview.data && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const snapshot = overview.data;
                    if (!snapshot) return;
                    downloadAdsCsv(
                      `google-ads-${accountId}.csv`,
                      ['Type', 'Name', 'Status', 'Spend', 'Clicks', 'Conversions'],
                      [
                        ...snapshot.campaigns.map((row) => [
                          'Campaign',
                          row.name,
                          row.status,
                          row.spend,
                          row.clicks,
                          row.leads,
                        ]),
                        ...snapshot.adGroups.map((row) => [
                          'Ad group',
                          row.name,
                          row.status,
                          row.spend,
                          row.clicks ?? '',
                          row.leads,
                        ]),
                        ...snapshot.ads.map((row) => [
                          'Ad',
                          row.name,
                          row.status,
                          row.spend,
                          row.clicks,
                          row.leads,
                        ]),
                      ]
                    );
                  }}
                >
                  Export CSV
                </Button>
              )}
            </div>
            {isAdmin && clientScope && clientScope.clients.length > 0 && current && (
              <select
                value={current.clientId ?? ''}
                onChange={(event) => void assign(event.target.value || null)}
                disabled={busy !== null}
                className="border-border bg-surface h-9 rounded-lg border px-3 text-sm"
                aria-label="Assigned client"
              >
                <option value="">Agency (no client)</option>
                {clientScope.clients.map((client) => (
                  <option key={client.id} value={client.id}>
                    {client.name}
                  </option>
                ))}
              </select>
            )}
            {overview.data && (
              <span className="text-muted-foreground text-xs">
                {overview.data.since} → {overview.data.until}
              </span>
            )}
          </div>

          {since && until && since > until && (
            <p role="alert" className="text-danger text-sm">
              The first day is after the last day, so these are still the{' '}
              {adsPresetDays(datePreset)}-day numbers.
            </p>
          )}

          <div className="flex flex-wrap gap-1" role="tablist" aria-label="Google Ads tables">
            {[
              { id: 'overview' as const, label: 'Overview' },
              ...GOOGLE_ADS_TABS,
              { id: 'log' as const, label: 'Changes' },
            ].map((item) => (
              <Button
                key={item.id}
                size="sm"
                role="tab"
                aria-selected={tab === item.id}
                variant={tab === item.id ? 'primary' : 'ghost'}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </Button>
            ))}
          </div>

          {tab === 'log' && accountId && current && (
            <AdsChangeLog
              platform="google"
              accountId={accountId}
              currency={current.currency}
              onBack={() => setTab('overview')}
            />
          )}
          {tab !== 'log' && tab !== 'overview' && accountId && current && (
            <GoogleAdsReportTab
              key={`${accountId}:${tab}`}
              tab={tab}
              accountId={accountId}
              date={dateQuery}
              currency={current.currency}
              campaigns={overview.data?.campaigns ?? []}
              onChange={isAdmin ? setChange : undefined}
            />
          )}

          {tab === 'overview' && overview.data && <SavedNote {...savedNoteProps(overview)} />}
          {tab === 'overview' && overview.error && !overview.data && (
            <p
              role="alert"
              className="border-danger/40 bg-danger/10 text-danger rounded-xl border px-3 py-2.5 text-sm"
            >
              {overview.error.message}{' '}
              <button
                type="button"
                className="underline"
                disabled={overview.isValidating}
                onClick={() => void overview.mutate()}
              >
                {overview.isValidating ? 'Loading…' : 'Try again'}
              </button>
            </p>
          )}
          {tab === 'overview' && !overview.data && !overview.error && (
            <p className="text-muted-foreground text-sm">
              Loading the numbers. The first time this can take a minute.
            </p>
          )}
          {tab === 'overview' && overview.data && (
            <GoogleOverviewBody
              data={overview.data}
              onSelectCampaign={(campaign) => setDetail({ kind: 'campaign', campaign })}
              onSelectAdGroup={(adset) => setDetail({ kind: 'adset', adset })}
              onSelectAd={(ad) => setDetail({ kind: 'ad', ad })}
              onChange={isAdmin ? setChange : undefined}
            />
          )}
        </>
      )}
      {change && accountId && current && (
        <AdsChangeDialog
          platform="google"
          change={change}
          accountId={accountId}
          currency={current.currency}
          onRun={runChange}
          onClose={() => setChange(null)}
        />
      )}
      {detail && overview.data && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40 p-4">
          <button
            type="button"
            className="absolute inset-0 cursor-default"
            aria-label="Close"
            onClick={() => setDetail(null)}
          />
          <aside className="border-border bg-surface relative w-full max-w-md space-y-3 rounded-2xl border p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
                  {detail.kind === 'campaign'
                    ? 'Campaign'
                    : detail.kind === 'adset'
                      ? 'Ad group'
                      : 'Ad'}
                </p>
                <h3 className="mt-1 text-lg font-semibold">
                  {detail.kind === 'campaign'
                    ? detail.campaign.name
                    : detail.kind === 'adset'
                      ? detail.adset.name
                      : detail.ad.name}
                </h3>
              </div>
              <Button size="sm" variant="secondary" onClick={() => setDetail(null)}>
                Close
              </Button>
            </div>
            <Totals
              currency={overview.data.account.currency}
              totals={{
                spend:
                  detail.kind === 'campaign'
                    ? detail.campaign.spend
                    : detail.kind === 'adset'
                      ? detail.adset.spend
                      : detail.ad.spend,
                impressions:
                  detail.kind === 'campaign'
                    ? detail.campaign.impressions
                    : detail.kind === 'adset'
                      ? detail.adset.impressions
                      : detail.ad.impressions,
                reach:
                  detail.kind === 'campaign'
                    ? detail.campaign.reach
                    : detail.kind === 'adset'
                      ? detail.adset.reach
                      : detail.ad.reach,
                clicks:
                  detail.kind === 'campaign'
                    ? detail.campaign.clicks
                    : detail.kind === 'adset'
                      ? detail.adset.clicks
                      : detail.ad.clicks,
                ctr:
                  detail.kind === 'campaign'
                    ? detail.campaign.ctr
                    : detail.kind === 'adset'
                      ? detail.adset.ctr
                      : detail.ad.ctr,
                cpc:
                  detail.kind === 'campaign'
                    ? detail.campaign.cpc
                    : detail.kind === 'adset'
                      ? detail.adset.cpc
                      : detail.ad.cpc,
                leads:
                  detail.kind === 'campaign'
                    ? detail.campaign.leads
                    : detail.kind === 'adset'
                      ? detail.adset.leads
                      : detail.ad.leads,
                costPerLead:
                  detail.kind === 'campaign'
                    ? detail.campaign.costPerLead
                    : detail.kind === 'adset'
                      ? detail.adset.costPerLead
                      : detail.ad.costPerLead,
              }}
            />
          </aside>
        </div>
      )}
    </div>
  );
}
