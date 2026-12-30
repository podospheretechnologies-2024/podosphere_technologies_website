'use client';

import { useAdsChangeLog } from '../../hooks/use-ads';
import { GOOGLE_ADS_ACCOUNTS_API_ROUTE } from '../../hooks/use-google-ads';
import type { AdsChangeLogItem, AdsCreatedLevel } from '../../types/ads';
import { Pill } from '../growth/growth-ui';
import { shortMoney } from './ads-extra-columns';

const ACTIONS: Record<AdsChangeLogItem['action'], string> = {
  status: 'Pause or turn on',
  budget: 'Daily budget',
  rename: 'Name',
  duplicate: 'Paused copy',
  create_lead_campaign: 'New lead campaign',
  exclude_term: 'Excluded search term',
};

const LEVELS: Record<AdsCreatedLevel | 'ad_group', string> = {
  campaign: 'Campaign',
  adset: 'Ad set',
  ad: 'Ad',
  creative: 'Text and picture of the ad',
  image: 'Picture',
  negative: 'Negative keyword',
  ad_group: 'Ad group',
};

const RESULTS: Record<AdsChangeLogItem['result'], { label: string; tone: string }> = {
  ok: { label: 'Done', tone: 'good' },
  failed: { label: 'Not done', tone: 'bad' },
  partial: { label: 'Partly done', tone: 'warn' },
  unsure: { label: 'Check in', tone: 'warn' },
};

const levelName = (level: string) => LEVELS[level as keyof typeof LEVELS] ?? level;

const PLATFORM = { meta: 'Meta', google: 'Google Ads' };
export type AdsPlatform = keyof typeof PLATFORM;

const time = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso)
  );

/** "₹300 to ₹360 a day"; the value before is missing when the change stopped before it was read. */
export function changeText(item: AdsChangeLogItem, currency: string): string {
  const { before, after } = item;
  const show = (value: unknown): string | null => {
    if (typeof value === 'number') return shortMoney(value, currency);
    if (value === 'ACTIVE') return 'On';
    if (value === 'PAUSED') return 'Paused';
    return typeof value === 'string' && value ? value : null;
  };
  const step = (key: string) => {
    const [from, to] = [show(before[key]), show(after[key])];
    return from && to ? `${from} to ${to}` : (to ?? '');
  };
  if (item.action === 'status') return step('status');
  if (item.action === 'budget') return `${step('dailyBudget')} a day`;
  if (item.action === 'rename') return step('name');
  if (item.action === 'create_lead_campaign') {
    return `Paused, ${show(after.dailyBudget) ?? ''} a day`;
  }
  if (item.action === 'exclude_term') {
    return `"${show(after.term) ?? ''}", ${after.matchType === 'PHRASE' ? 'phrase' : 'exact'} match`;
  }
  return 'Paused copy';
}

/** Every change this app tried in this ad account, also the ones that failed. */
export function AdsChangeLog({
  accountId,
  currency,
  onBack,
  platform = 'meta',
}: {
  accountId: string;
  currency: string;
  onBack: () => void;
  platform?: AdsPlatform;
}) {
  const { data, error } = useAdsChangeLog(
    accountId,
    platform === 'google' ? GOOGLE_ADS_ACCOUNTS_API_ROUTE : undefined
  );
  return (
    <div className="flex-1 overflow-auto bg-[#F0F2F5] p-4">
      <button type="button" onClick={onBack} className="text-[13px] font-semibold text-[#1877F2]">
        ← {platform === 'google' ? 'Overview' : 'Campaigns'}
      </button>
      <h2 className="text-[17px] font-bold text-[#050505]">Changes made from Podo Social</h2>
      <p className="mb-4 text-[13px] text-[#65676B]">
        The last 100, also the ones that failed. Changes made in{' '}
        {platform === 'google' ? 'Google Ads itself' : 'Meta Ads Manager'} are not here.
      </p>
      {error && (
        <p className="mb-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-sm text-[#DC2626]">
          {error.message}
        </p>
      )}
      {!data && !error && <p className="text-sm text-[#65676B]">Loading changes…</p>}
      {data && <AdsChangeTable changes={data.changes} currency={currency} platform={platform} />}
    </div>
  );
}

export function AdsChangeTable({
  changes,
  currency,
  platform = 'meta',
}: {
  changes: AdsChangeLogItem[];
  currency: string;
  platform?: AdsPlatform;
}) {
  if (changes.length === 0) {
    return (
      <p className="rounded-lg border border-[#DADDE1] bg-white p-6 text-sm text-[#65676B]">
        No changes yet.
      </p>
    );
  }
  return (
    <div className="overflow-x-auto rounded-lg border border-[#DADDE1] bg-white shadow-sm">
      <table className="w-full min-w-[760px] text-left text-[13px]">
        <thead className="bg-[#F5F6F7] text-[11px] font-semibold tracking-wide text-[#65676B] uppercase">
          <tr>
            <th className="px-3 py-2.5">When</th>
            <th className="px-3 py-2.5">Who</th>
            <th className="px-3 py-2.5">What</th>
            <th className="px-3 py-2.5">Change</th>
            <th className="px-3 py-2.5">Result</th>
          </tr>
        </thead>
        <tbody>
          {changes.map((item) => (
            <tr key={item.id} className="border-t border-[#DADDE1] align-top">
              <td className="px-3 py-2 whitespace-nowrap">{time(item.createdAt)}</td>
              <td className="px-3 py-2">{item.userName ?? 'Support'}</td>
              <td className="max-w-[260px] px-3 py-2">
                <p className="font-medium break-words">{item.entityName}</p>
                <p className="text-[#65676B]">
                  {ACTIONS[item.action] ?? item.action} · {levelName(item.level)}
                </p>
              </td>
              <td className="max-w-[260px] px-3 py-2 break-words">{changeText(item, currency)}</td>
              <td className="max-w-[320px] px-3 py-2">
                <Pill tone={RESULTS[item.result]?.tone}>
                  {RESULTS[item.result]?.label ?? item.result}
                  {item.result === 'unsure' && ` ${PLATFORM[platform]}`}
                </Pill>
                {item.error && <p className="mt-1 break-words text-[#65676B]">{item.error}</p>}
                {item.created.length > 0 && (
                  <p className="mt-1 text-[11px] break-all text-[#8A8D91]">
                    In {PLATFORM[platform]}:{' '}
                    {item.created.map((made) => `${levelName(made.level)} ${made.id}`).join(', ')}
                  </p>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
