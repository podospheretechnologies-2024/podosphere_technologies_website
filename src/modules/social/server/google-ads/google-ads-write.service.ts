import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { scopeWhere, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { ADS_MAX_BUDGET_INCREASE } from '../../config/ads';
import type { AdsChangeLogItem } from '../../types/ads';
import type { GoogleAdsExcludeMatch, GoogleAdsWriteKind } from '../../types/google-ads';
import {
  listChanges,
  logged,
  lowestRecentBudget,
  UnsureError,
  withLock,
  type ChangeAccount,
} from '../ads/ads-change';
import {
  GoogleAdsError,
  normalizeStatus,
  num,
  openGoogleAdsAccount,
  type GaqlRow,
} from './google-ads-client';
import { changeSavedRows } from './google-ads-report.service';
import { googleEntityChanged } from './google-ads-sync';

/*
 * Everything that changes a Google Ads account. Same safety as the Meta side (ads-write.service.ts):
 * the live object is read first and must be in this account, every change is in AdChangeLog, also
 * when it fails, and nothing is sent twice. Google checks each change with `validateOnly` before the
 * real call. The shapes and the pages they come from: docs/GOOGLE_ADS_SETUP.md.
 */

const MICROS = 1_000_000;
/** A change must answer in this time; without an answer it counts as unsure. */
const CALL_TIMEOUT_MS = 60_000;
const NOT_FOUND = 'Not found in this Google Ads account';
const LOOK_FIRST = 'The change may be in place. Look in Google Ads before you try again.';

type OpenAccount = Awaited<ReturnType<typeof openGoogleAdsAccount>>;

interface WriteAccount extends ChangeAccount {
  googleCustomerId: string;
  currency: string;
}

async function writeAccount(scope: ClientScope, googleCustomerId: string): Promise<WriteAccount> {
  const account = await prisma.socialGoogleAdsAccount.findFirst({
    where: { googleCustomerId, ...scopeWhere(scope) },
    select: { organizationId: true, googleCustomerId: true, currency: true },
  });
  if (!account) throw new HttpError(404, 'Google Ads account not found');
  // Not the id of our row: a reconnect makes a new row, and the budgets of the last 24 hours and the
  // log have to survive that.
  return { ...account, id: `google:${account.googleCustomerId}` };
}

const READ: Record<GoogleAdsWriteKind, { fields: string; id: string; status: string }> = {
  campaign: {
    fields: 'campaign.resource_name, campaign.id, campaign.name, campaign.status',
    id: 'campaign.id',
    status: 'campaign.status',
  },
  ad_group: {
    fields: 'ad_group.resource_name, ad_group.id, ad_group.name, ad_group.status',
    id: 'ad_group.id',
    status: 'ad_group.status',
  },
  ad: {
    fields:
      'ad_group_ad.resource_name, ad_group_ad.ad.id, ad_group_ad.ad.name, ad_group_ad.status, ad_group_ad.ad.responsive_search_ad.headlines',
    id: 'ad_group_ad.ad.id',
    status: 'ad_group_ad.status',
  },
};
const RESOURCE: Record<GoogleAdsWriteKind, string> = {
  campaign: 'campaigns',
  ad_group: 'adGroups',
  ad: 'adGroupAds',
};
const BUDGET_FIELDS =
  'campaign_budget.resource_name, campaign_budget.amount_micros, campaign_budget.explicitly_shared, campaign_budget.period, campaign_budget.reference_count';

interface LiveEntity {
  resourceName: string;
  name: string;
  status: string;
  budget: GaqlRow['campaignBudget'];
}

/** A read inside a change. It ends in time as well, or the lock could run out while it hangs. */
async function ask(google: OpenAccount, query: string): Promise<GaqlRow[]> {
  try {
    return await google.run(query, AbortSignal.timeout(CALL_TIMEOUT_MS));
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(502, 'Google did not answer. Nothing was changed.');
  }
}

/** The live object, only when it is in this account and not removed. */
async function readLive(
  google: OpenAccount,
  kind: GoogleAdsWriteKind,
  id: string,
  withBudget = false
): Promise<LiveEntity> {
  // The id becomes part of a query.
  if (!/^\d{1,20}$/.test(id)) throw new HttpError(404, NOT_FOUND);
  const read = READ[kind];
  const from = kind === 'ad' ? 'ad_group_ad' : kind;
  const rows = await ask(
    google,
    `SELECT ${read.fields}${withBudget ? `, ${BUDGET_FIELDS}` : ''} FROM ${from} WHERE ${read.id} = ${id} AND ${read.status} != 'REMOVED' LIMIT 2`
  );
  const [row] = rows;
  const entity =
    kind === 'campaign' ? row?.campaign : kind === 'ad_group' ? row?.adGroup : row?.adGroupAd;
  const ad = row?.adGroupAd?.ad;
  const liveId =
    kind === 'ad' ? ad?.id : kind === 'campaign' ? row?.campaign?.id : row?.adGroup?.id;
  const inAccount = `customers/${google.row.googleCustomerId}/${RESOURCE[kind]}/`;
  if (rows.length !== 1 || String(liveId) !== id || !entity?.resourceName?.startsWith(inAccount)) {
    throw new HttpError(404, NOT_FOUND);
  }
  const name =
    kind === 'ad'
      ? ad?.name || ad?.responsiveSearchAd?.headlines?.[0]?.text
      : kind === 'campaign'
        ? row.campaign?.name
        : row.adGroup?.name;
  return {
    resourceName: entity.resourceName,
    name: name || id,
    status: normalizeStatus(entity.status),
    budget: row.campaignBudget,
  };
}

interface MutateAnswer {
  /** One result per operation, e.g. `{ campaignResult: { resourceName } }`. */
  mutateOperationResponses?: Record<string, { resourceName?: string } | undefined>[];
}

/**
 * One operation, first as a check that changes nothing, then for real. Gives the resource name of
 * what was changed or made. Never sent again: an open outcome becomes an UnsureError.
 */
async function mutate(google: OpenAccount, operation: Record<string, unknown>): Promise<string> {
  const send = (validateOnly: boolean) =>
    google.post<MutateAnswer>(
      'googleAds:mutate',
      { mutateOperations: [operation], validateOnly },
      AbortSignal.timeout(CALL_TIMEOUT_MS)
    );
  try {
    await send(true);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(502, 'Google did not answer the check. Nothing was changed.');
  }
  let answer: MutateAnswer;
  try {
    answer = await send(false);
  } catch (error) {
    // 499 is Google's "cancelled": like a 5xx it does not say whether the change went in.
    const refused =
      error instanceof GoogleAdsError && error.googleStatus < 500 && error.googleStatus !== 499;
    if (refused) throw error;
    throw new UnsureError(LOOK_FIRST, 'Google');
  }
  const made = Object.values(answer?.mutateOperationResponses?.[0] ?? {})
    .map((result) => result?.resourceName)
    .find((name) => typeof name === 'string' && name);
  if (!made) throw new UnsureError(LOOK_FIRST, 'Google');
  return made;
}

/** One change at a time for one object: a second click waits for the first, or is told to. */
const oneAtATime = <T>(account: WriteAccount, id: string, run: () => Promise<T>) =>
  withLock(
    `ads:google:${account.organizationId}:${account.googleCustomerId}:${id}`,
    'This is being changed right now. Wait a moment.',
    run
  );

/** An amount in micros, or null when it is not a usable amount. */
function toMicros(amount: number): number | null {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const micros = Math.round(amount * MICROS);
  // 19.99 * 1,000,000 is 19989999.999999996: allow the rounding of the computer and nothing more.
  if (!Number.isSafeInteger(micros) || micros < 1 || Math.abs(amount * MICROS - micros) > 0.01) {
    return null;
  }
  return micros;
}

/** The smallest step of money in this currency, as Google has it (10,000 micros is one paisa). */
async function billableUnit(google: OpenAccount, currency: string): Promise<number> {
  if (!/^[A-Z]{3}$/.test(currency)) throw new HttpError(422, 'This account has no known currency');
  const [row] = await ask(
    google,
    `SELECT currency_constant.billable_unit_micros FROM currency_constant WHERE currency_constant.code = '${currency}'`
  );
  const unit = num(row?.currencyConstant?.billableUnitMicros);
  if (!Number.isSafeInteger(unit) || unit < 1) {
    throw new HttpError(502, `Google did not say how to count ${currency}. Nothing was changed.`);
  }
  return unit;
}

/** The daily budget in micros, only when it is this campaign's own. */
function ownDailyBudget(budget: LiveEntity['budget']): { resourceName: string; micros: number } {
  if (budget?.explicitlyShared === true || num(budget?.referenceCount) > 1) {
    throw new HttpError(
      422,
      'This budget is shared by several campaigns. Change it in Google Ads.'
    );
  }
  // Only a clear "not shared" counts: a missing answer could be somebody else's money.
  if (budget?.explicitlyShared !== false) {
    throw new HttpError(
      422,
      'Google did not say whether this budget is shared. Change it in Google Ads.'
    );
  }
  const micros = num(budget.amountMicros);
  if (budget.period !== 'DAILY' || !budget.resourceName || !(micros > 0)) {
    throw new HttpError(422, 'This campaign has no daily budget. Change it in Google Ads.');
  }
  return { resourceName: budget.resourceName, micros };
}

/** Google has the change already, so a problem with our own copy must not look like a failed change. */
async function updateSaved(update: () => Promise<void>): Promise<void> {
  await update().catch((error) =>
    console.error('[google-ads] a change is not in the saved numbers yet', error)
  );
}

/**
 * For a change without a clear answer: saves what Google has now, so that the page does not show the
 * old state until the next read. The change is never sent again, and the error stays the same.
 */
async function savedThenThrown(error: unknown, readBack: () => Promise<void>): Promise<never> {
  if (error instanceof UnsureError) await updateSaved(readBack);
  throw error;
}

async function saveStatus(
  google: OpenAccount,
  kind: GoogleAdsWriteKind,
  id: string,
  { resourceName, status }: Pick<LiveEntity, 'resourceName' | 'status'>
): Promise<void> {
  if (status !== 'ACTIVE' && status !== 'PAUSED') return;
  await googleEntityChanged(google.row.id, kind, savedId(resourceName), {
    status: status === 'ACTIVE' ? 'ENABLED' : 'PAUSED',
  });
  if (kind === 'campaign') {
    await changeSavedRows(google.row.id, 'campaigns', (row) =>
      row.id === id ? { ...row, status } : row
    );
  }
}

/** "customers/1/adGroupAds/20~30" is saved as "20~30". */
const savedId = (resourceName: string) => resourceName.split('/').pop() ?? '';

const EXCLUDED: Record<string, string> = { NONE: 'EXCLUDED', ADDED: 'ADDED_EXCLUDED' };

const UPDATE_OPERATION: Record<GoogleAdsWriteKind, string> = {
  campaign: 'campaignOperation',
  ad_group: 'adGroupOperation',
  ad: 'adGroupAdOperation',
};

export const googleAdsWriteService = {
  /** Pause or turn on one campaign, ad group or ad. */
  async setStatus(
    scope: ClientScope,
    googleCustomerId: string,
    userId: string,
    input: { kind: GoogleAdsWriteKind; id: string; status: 'ACTIVE' | 'PAUSED' }
  ): Promise<{ id: string; status: 'ACTIVE' | 'PAUSED' }> {
    const account = await writeAccount(scope, googleCustomerId);
    const { kind, id, status } = input;
    return logged(
      account,
      userId,
      { action: 'status', level: kind, entityId: id, after: { status } },
      async (note) => {
        const google = await openGoogleAdsAccount(scope, googleCustomerId);
        await oneAtATime(account, `${kind}:${id}`, async () => {
          const live = await readLive(google, kind, id);
          note({ entityName: live.name, before: { status: live.status } });
          await mutate(google, {
            [UPDATE_OPERATION[kind]]: {
              updateMask: 'status',
              update: {
                resourceName: live.resourceName,
                status: status === 'ACTIVE' ? 'ENABLED' : 'PAUSED',
              },
            },
          }).catch((error) =>
            savedThenThrown(error, async () =>
              saveStatus(google, kind, id, await readLive(google, kind, id))
            )
          );
          await updateSaved(() => saveStatus(google, kind, id, { ...live, status }));
        });
        return { id, status };
      }
    );
  },

  /**
   * A new daily budget for a campaign that has its own. `expectedCurrent` is what the person saw:
   * when Google has another value now, nothing changes. Amounts are in the currency people read.
   */
  async changeDailyBudget(
    scope: ClientScope,
    googleCustomerId: string,
    userId: string,
    input: { id: string; amount: number; expectedCurrent: number }
  ): Promise<{ id: string; dailyBudget: number }> {
    const account = await writeAccount(scope, googleCustomerId);
    const { id, amount, expectedCurrent } = input;
    const { currency } = account;
    return logged(
      account,
      userId,
      { action: 'budget', level: 'campaign', entityId: id, after: { dailyBudget: amount } },
      async (note, keep) => {
        const next = toMicros(amount);
        if (next === null) throw new HttpError(422, 'Enter an amount above 0.');
        const google = await openGoogleAdsAccount(scope, googleCustomerId);
        await oneAtATime(account, `campaign:${id}`, async () => {
          const live = await readLive(google, 'campaign', id, true);
          note({ entityName: live.name });
          const budget = ownDailyBudget(live.budget);
          const now = budget.micros / MICROS;
          const saveBudget = (micros: number) =>
            googleEntityChanged(google.row.id, 'campaign', id, { budgetMicros: BigInt(micros) });
          note({ before: { dailyBudget: now } });
          if (toMicros(expectedCurrent) !== budget.micros) {
            // The page shows the saved budget: it has to be right after the reload asked for here.
            await updateSaved(() => saveBudget(budget.micros));
            throw new HttpError(
              409,
              `The daily budget in Google Ads is ${now} ${currency} now. Refresh the page and try again.`,
              { current: now }
            );
          }
          if (next === budget.micros) throw new HttpError(422, 'That is the budget already');

          const lowest = Math.min(now, (await lowestRecentBudget(account, id)) ?? now);
          const highest = Math.round(lowest * MICROS * (1 + ADS_MAX_BUDGET_INCREASE));
          // Lowering is always fine, also when the budget is above the limit by now.
          if (next > budget.micros && next > highest) {
            throw new HttpError(
              422,
              `A daily budget can at most double within 24 hours: up to ${highest / MICROS} ${currency} now. Change more in Google Ads.`
            );
          }
          const unit = await billableUnit(google, currency);
          if (next % unit !== 0) {
            throw new HttpError(422, `Enter an amount in steps of ${unit / MICROS} ${currency}.`);
          }
          // Before the lock goes: the next change reads the old budget from this row.
          await keep();
          await mutate(google, {
            campaignBudgetOperation: {
              // Snake case inside the mask, camel case outside it: as in Google's REST examples.
              updateMask: 'amount_micros',
              update: { resourceName: budget.resourceName, amountMicros: next },
            },
          }).catch((error) =>
            savedThenThrown(error, async () => {
              const after = await readLive(google, 'campaign', id, true);
              await saveBudget(ownDailyBudget(after.budget).micros);
            })
          );
          await updateSaved(() => saveBudget(next));
        });
        return { id, dailyBudget: amount };
      }
    );
  },

  /** A search term as a negative keyword of one campaign or ad group: no ad for that search again. */
  async excludeTerm(
    scope: ClientScope,
    googleCustomerId: string,
    userId: string,
    input: {
      level: 'campaign' | 'ad_group';
      id: string;
      term: string;
      matchType: GoogleAdsExcludeMatch;
    }
  ): Promise<{ id: string; term: string }> {
    const account = await writeAccount(scope, googleCustomerId);
    const { level, id, term, matchType } = input;
    return logged(
      account,
      userId,
      { action: 'exclude_term', level, entityId: id, after: { term, matchType } },
      async (note) => {
        const google = await openGoogleAdsAccount(scope, googleCustomerId);
        await oneAtATime(account, `${level}:${id}`, async () => {
          const live = await readLive(google, level, id);
          note({ entityName: live.name });
          const keyword = { text: term, matchType };
          const made = await mutate(
            google,
            level === 'campaign'
              ? {
                  campaignCriterionOperation: {
                    create: { campaign: live.resourceName, negative: true, keyword },
                  },
                }
              : {
                  adGroupCriterionOperation: {
                    create: { adGroup: live.resourceName, negative: true, keyword },
                  },
                }
          );
          note({ createdIds: [{ level: 'negative', id: made.split('/').pop() ?? made }] });
          await updateSaved(() =>
            changeSavedRows(google.row.id, 'search_terms', (row) =>
              row.term === term && (level === 'campaign' ? row.campaignId : row.adGroupId) === id
                ? { ...row, status: EXCLUDED[row.status] ?? row.status }
                : row
            )
          );
        });
        return { id, term };
      }
    );
  },

  /** The last changes made here, newest first. */
  async changeLog(scope: ClientScope, googleCustomerId: string): Promise<AdsChangeLogItem[]> {
    return listChanges(await writeAccount(scope, googleCustomerId));
  },
};
