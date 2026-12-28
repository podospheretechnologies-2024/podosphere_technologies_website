import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { redis } from '@/shared/lib/redis';
import { scopeWhere, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import {
  ADS_MAX_BUDGET_INCREASE,
  budgetAmountHint,
  fromMetaMinorUnits,
  toMetaMinorUnits,
} from '../../config/ads';
import type { AdsChangeAction, AdsChangeLogItem, AdsCreatedObject } from '../../types/ads';
import { graphDelete, type GraphList } from '../integrations/providers/meta/graph-client';
import { mediaRepository } from '../media/media.repository';
import { getStorage } from '../storage/storage.factory';
import { requireActiveLeadForm } from './ads-lead-forms.service';
import {
  AdsGraphError,
  adsGraphConfig,
  adsGraphGet,
  adsGraphPost,
  adsService,
} from './ads.service';
import type { AdsLeadCampaignBody } from './ads.schema';

/*
 * Everything that changes a Meta ad account. Each change is first checked against Meta (the object
 * must belong to this ad account), then written to AdChangeLog, also when it fails. Whatever is
 * created here is PAUSED; only setEntityStatus switches something on.
 */

export type AdsWriteKind = 'campaign' | 'adset' | 'ad';
type BudgetKind = Exclude<AdsWriteKind, 'ad'>;

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long a repeated create request gets the first answer again. */
const ONCE_SECONDS = 24 * 60 * 60;
/** Longer than two Meta calls can hang. */
const LOCK_SECONDS = 15 * 60;
// Compare-and-delete in one step, so a slow change never releases the lock of the next one.
const RELEASE_LOCK = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0`;
/** Meta copies at most this many ad sets and ads along with one object in a direct call. */
const MAX_COPY_CHILDREN = 3;
const STATUS_AT_ONCE = 5;
const LOG_ROWS = 100;
const LOOK_FIRST = 'The change may be in place. Look in Meta Ads Manager before you try again.';
const NOT_FOUND = 'Not found in this ad account';
const LABELS: Record<AdsCreatedObject['level'], string> = {
  campaign: 'campaign',
  adset: 'ad set',
  ad: 'ad',
  creative: 'ad text and picture',
  image: 'picture',
};

/** The change may have reached Meta although no clear answer came back: never repeat it blindly. */
class UnsureError extends HttpError {
  constructor(what: string) {
    super(502, `Meta gave no clear answer. ${what}`);
  }
}

/** A create that failed and could not be cleaned up. */
class LeftoverError extends HttpError {}

interface WriteAccount {
  id: string;
  organizationId: string;
  customerId: string | null;
  externalId: string;
  currency: string;
}

interface LiveEntity {
  id: string;
  name: string;
  status: string;
  /** In minor units, as Meta sends them; null when not set on this object. */
  dailyBudget: number | null;
  lifetimeBudget: number | null;
}

async function writeAccount(scope: ClientScope, accountId: string): Promise<WriteAccount> {
  const account = await prisma.adAccount.findFirst({
    where: { externalId: accountId, ...scopeWhere(scope) },
    select: { id: true, organizationId: true, customerId: true, externalId: true, currency: true },
  });
  if (!account) throw new HttpError(404, 'Ad account not found in this workspace');
  return account;
}

const errorText = (error: unknown) =>
  (error instanceof HttpError ? error.message : 'Something went wrong').slice(0, 500);

/** Numbers and pictures of the Ads page are kept for 15 minutes; after a change they are old. */
async function dropOverviewCache(accountId: string): Promise<void> {
  await redis.incr(`ads:overview:ver:${accountId}`).catch(() => undefined);
}

type LogPatch = Partial<{
  entityId: string;
  entityName: string;
  before: Prisma.InputJsonObject;
  after: Prisma.InputJsonObject;
  createdIds: AdsCreatedObject[];
  result: 'partial' | 'unsure';
  /** Said in the log also when the change went through. */
  error: string;
}>;

/**
 * Runs one change with its log row. The row is there before Meta is asked: without a log there is
 * no change, and a crash in the middle leaves a row that says so.
 */
async function logged<T>(
  account: WriteAccount,
  userId: string,
  entry: {
    action: AdsChangeAction;
    level: AdsWriteKind;
    entityId: string;
    entityName?: string;
    after: Prisma.InputJsonObject;
  },
  run: (
    note: (patch: LogPatch) => void,
    /** Stores what was noted so far. Fails when the log can't be written: then change nothing. */
    keep: () => Promise<void>
  ) => Promise<T>
): Promise<T> {
  const { id } = await prisma.adChangeLog.create({
    data: {
      ...entry,
      entityName: (entry.entityName ?? entry.entityId).slice(0, 512),
      before: {},
      organizationId: account.organizationId,
      adAccountId: account.id,
      userId,
      result: 'unsure',
      error: 'Not finished',
    },
    select: { id: true },
  });
  const patch: LogPatch = {};
  const noted = ({ createdIds, entityName, ...rest }: LogPatch) => ({
    ...rest,
    ...(entityName ? { entityName: entityName.slice(0, 512) } : {}),
    ...(createdIds?.length ? { createdIds: createdIds.map((item) => ({ ...item })) } : {}),
  });
  const keep = async () => {
    await prisma.adChangeLog.update({ where: { id }, data: noted(patch) });
  };
  const close = (result: string, error?: string) =>
    prisma.adChangeLog
      .update({ where: { id }, data: { result, error: error ?? null, ...noted(patch) } })
      // The change itself is done or refused by now; the answer must say that.
      .catch((failure) => console.error('[ads] could not finish the change log row', failure));
  try {
    const value = await run((next) => Object.assign(patch, next), keep);
    await close('ok');
    return value;
  } catch (error) {
    await close(error instanceof UnsureError ? 'unsure' : 'failed', errorText(error));
    throw error;
  } finally {
    // Also after a failure: part of it may be in place.
    await dropOverviewCache(account.externalId);
  }
}

/** One POST to Meta. An answer that leaves the outcome open becomes an UnsureError. */
async function send<T>(
  account: WriteAccount,
  token: string,
  path: string,
  body: Record<string, unknown>,
  ifUnsure = LOOK_FIRST
): Promise<T> {
  try {
    return await adsGraphPost<T>(token, path, body, account.externalId);
  } catch (error) {
    const refused =
      error instanceof AdsGraphError
        ? // 1 and 2 are Meta's own "unknown error" and "service unavailable".
          error.graphStatus < 500 && error.graphCode !== 1 && error.graphCode !== 2
        : error instanceof HttpError;
    if (refused) throw error;
    throw new UnsureError(ifUnsure);
  }
}

/** `success: false` comes with HTTP 200. */
async function change(
  account: WriteAccount,
  token: string,
  id: string,
  body: Record<string, unknown>
): Promise<void> {
  const answer = await send<{ success?: boolean }>(account, token, id, body);
  if (answer?.success === false) throw new HttpError(502, 'Meta did not accept this change.');
  if (answer?.success !== true) throw new UnsureError(LOOK_FIRST);
}

/** A field that only this kind of object has: asking an ad for `objective` fails. */
const KIND_FIELDS: Record<AdsWriteKind, string> = {
  campaign: 'objective,daily_budget,lifetime_budget',
  adset: 'campaign_id,billing_event,daily_budget,lifetime_budget',
  ad: 'adset_id',
};

const minorUnits = (value: unknown) => (Number(value) > 0 ? Number(value) : null);

/**
 * The live object, only when it is of this kind and belongs to this ad account. One token often
 * reaches the ad accounts of several clients, so Meta itself would accept a foreign id.
 */
export async function assertEntityInAccount(
  token: string,
  accountId: string,
  kind: AdsWriteKind,
  id: string
): Promise<LiveEntity> {
  if (!/^\d+$/.test(id)) throw new HttpError(404, NOT_FOUND);
  let live: Record<string, unknown>;
  try {
    live = await adsGraphGet<Record<string, unknown>>(
      token,
      id,
      { fields: `account_id,name,status,${KIND_FIELDS[kind]}` },
      accountId
    );
  } catch (error) {
    // 100: no such object, or an object without these fields.
    if (error instanceof AdsGraphError && error.graphCode === 100) {
      throw new HttpError(404, NOT_FOUND);
    }
    throw error;
  }
  const isKind =
    kind === 'campaign'
      ? Boolean(live.objective)
      : kind === 'adset'
        ? Boolean(live.campaign_id && live.billing_event)
        : Boolean(live.adset_id);
  if (`act_${live.account_id}` !== accountId || String(live.id) !== id || !isKind) {
    throw new HttpError(404, NOT_FOUND);
  }
  return {
    id,
    name: typeof live.name === 'string' ? live.name : id,
    status: typeof live.status === 'string' ? live.status : '',
    dailyBudget: minorUnits(live.daily_budget),
    lifetimeBudget: minorUnits(live.lifetime_budget),
  };
}

const busy = () => new HttpError(503, 'Could not check for a double click. Try again in a moment.');

/** Runs one change at a time for this key, so two clicks can't both pass the same check. */
async function withLock<T>(key: string, taken: string, run: () => Promise<T>): Promise<T> {
  const mine = randomUUID();
  const free = await redis.set(key, mine, 'EX', LOCK_SECONDS, 'NX').catch(() => {
    throw busy();
  });
  if (!free) throw new HttpError(409, taken);
  try {
    return await run();
  } finally {
    await redis.eval(RELEASE_LOCK, 1, key, mine).catch(() => undefined);
  }
}

/** What a repeated request gets while or after the first one ran. */
type OnceState = { input: string; value: unknown } | { status: number; error: string } | 'running';

/**
 * Creates once per request id, for a double click, a retry or a resent request. A clean failure
 * frees the id. When something may be in Meta already, the same id keeps getting that error.
 */
async function once<T>(
  account: WriteAccount,
  { requestId, ...input }: { requestId: string },
  run: () => Promise<T>
): Promise<T> {
  const key = `ads:once:${account.id}:${requestId}`;
  const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  const save = (state: OnceState) =>
    redis.set(key, JSON.stringify(state), 'EX', ONCE_SECONDS).catch(() => undefined);
  const first = await redis
    .set(key, JSON.stringify('running'), 'EX', ONCE_SECONDS, 'NX')
    .catch(() => {
      throw busy();
    });
  if (!first) {
    const raw = await redis.get(key).catch(() => null);
    const state = raw ? (JSON.parse(raw) as OnceState) : 'running';
    if (state === 'running') {
      throw new HttpError(409, 'This is being created already. Reload the page in a moment.');
    }
    if ('error' in state) throw new HttpError(state.status, state.error);
    if (state.input !== fingerprint) {
      throw new HttpError(
        409,
        'This was created already with the details you sent first. Reload the page to see it.'
      );
    }
    return state.value as T;
  }
  try {
    // Another tab or person has another request id: the same thing twice at one moment is refused.
    const value = await withLock(
      `ads:creating:${account.id}:${fingerprint}`,
      'The same one is being created right now. Reload the page in a moment.',
      run
    );
    await save({ input: fingerprint, value });
    return value;
  } catch (error) {
    if (error instanceof UnsureError || error instanceof LeftoverError) {
      await save({ status: error.status, error: error.message });
    } else {
      await redis.del(key).catch(() => undefined);
    }
    throw error;
  }
}

/**
 * The lowest daily budget this object had at a change of the last 24 hours, if there was one. A copy
 * made in that time counts with the budget of its source, or copying would get around the limit.
 */
async function lowestRecentBudget(account: WriteAccount, entityId: string): Promise<number | null> {
  const rows = await prisma.adChangeLog.findMany({
    where: {
      organizationId: account.organizationId,
      adAccountId: account.id,
      OR: [{ action: 'budget', entityId }, { action: 'duplicate' }],
      createdAt: { gte: new Date(Date.now() - DAY_MS) },
    },
    select: { action: true, before: true, createdIds: true },
  });
  const budgets = rows
    .map((row) =>
      row.action === 'budget'
        ? // What Meta answered at that moment, so refused changes count as well.
          (row.before as { dailyBudget?: unknown } | null)?.dailyBudget
        : (row.createdIds as AdsCreatedObject[] | null)?.find((made) => made.id === entityId)
            ?.dailyBudget
    )
    .filter((value): value is number => typeof value === 'number' && value > 0);
  return budgets.length ? Math.min(...budgets) : null;
}

interface CopyChild {
  id: string;
  status?: string;
  daily_budget?: string;
}

/** The ad sets and ads under this object; per level at most one more than a copy may have. */
async function childrenOf(
  token: string,
  accountId: string,
  kind: AdsWriteKind,
  id: string
): Promise<(CopyChild & { level: 'adset' | 'ad' })[]> {
  const levels =
    kind === 'campaign' ? (['adset', 'ad'] as const) : kind === 'adset' ? (['ad'] as const) : [];
  const lists = await Promise.all(
    levels.map(async (level) => {
      const { data } = await adsGraphGet<GraphList<CopyChild>>(
        token,
        `${id}/${level}s`,
        {
          fields: level === 'adset' ? 'id,status,daily_budget' : 'id,status',
          limit: MAX_COPY_CHILDREN + 1,
        },
        accountId
      );
      return data.map((child) => ({ ...child, level }));
    })
  );
  return lists.flat();
}

const parts = (count: number) => `${count} part${count === 1 ? '' : 's'} of the copy`;

/** Pauses what is on inside a fresh copy. Gives what to tell the person; null when all was paused. */
async function pauseChildren(
  account: WriteAccount,
  token: string,
  children: CopyChild[]
): Promise<{ note: string | null; sure: boolean }> {
  const on = children.filter((child) => child.status !== 'PAUSED');
  if (on.length === 0) return { note: null, sure: true };
  const results = await Promise.allSettled(
    on.map((child) => change(account, token, child.id, { status: 'PAUSED' }))
  );
  const stillOn = on.filter((_, index) => results[index].status === 'rejected');
  if (stillOn.length === 0) {
    return { note: `Paused now: ${parts(on.length)} that came out switched on.`, sure: true };
  }
  const names = stillOn.map((child) => child.id).join(', ');
  return {
    note: `Could not pause ${parts(stillOn.length)} (${names}). Do that in Meta Ads Manager before you turn on the copy.`,
    sure: false,
  };
}

/**
 * Newest first, so an ad goes before its ad set. Gives back what Meta did not delete. A creative
 * stays: Meta may have given one that was there before, and other ads may use it. It costs nothing.
 */
async function undo(token: string, created: AdsCreatedObject[]): Promise<AdsCreatedObject[]> {
  const left: AdsCreatedObject[] = [];
  for (const item of created.filter(({ level }) => level !== 'creative').reverse()) {
    try {
      const answer = await graphDelete<{ success?: boolean }>(adsGraphConfig(), item.id, token);
      if (answer?.success !== true) left.push(item);
    } catch {
      left.push(item);
    }
  }
  return left;
}

/** The picture as Meta takes it: JPEG or PNG, base64. Only from the library of this client. */
async function pictureBytes(
  scope: ClientScope,
  account: WriteAccount,
  mediaId: string
): Promise<string> {
  const media = await mediaRepository.findUsable(scope, mediaId);
  if (!media || (media.customerId !== null && media.customerId !== account.customerId)) {
    throw new HttpError(404, 'Picture not found in the media library of this client');
  }
  if (media.type !== 'IMAGE') throw new HttpError(422, 'Choose a picture, not a video');
  const file = await getStorage().read(media.name);
  const ready = media.mimeType === 'image/jpeg' || media.mimeType === 'image/png';
  return (ready ? file : await sharp(file).jpeg({ quality: 92 }).toBuffer()).toString('base64');
}

export const adsWriteService = {
  /** Pause or resume campaigns, ad sets or ads. One that fails does not stop the others. */
  async setEntityStatus(
    scope: ClientScope,
    accountId: string,
    userId: string,
    kind: AdsWriteKind,
    ids: string[],
    status: 'ACTIVE' | 'PAUSED'
  ): Promise<{ updated: string[]; failed: { id: string; error: string }[] }> {
    const account = await writeAccount(scope, accountId);
    let tokenRead: Promise<string> | undefined;
    const setOne = (id: string) =>
      logged(
        account,
        userId,
        { action: 'status', level: kind, entityId: id, after: { status } },
        async (note) => {
          // Read once, but inside the logged part: a missing token is a failed change as well.
          const token = await (tokenRead ??= adsService.requireAccountToken(scope, accountId));
          const live = await assertEntityInAccount(token, accountId, kind, id);
          note({ entityName: live.name, before: { status: live.status } });
          await change(account, token, id, { status });
        }
      );

    const unique = [...new Set(ids)];
    const updated: string[] = [];
    const failed: { id: string; error: string }[] = [];
    for (let start = 0; start < unique.length; start += STATUS_AT_ONCE) {
      const batch = unique.slice(start, start + STATUS_AT_ONCE);
      const results = await Promise.allSettled(batch.map(setOne));
      results.forEach((result, index) => {
        if (result.status === 'fulfilled') updated.push(batch[index]);
        else failed.push({ id: batch[index], error: errorText(result.reason) });
      });
    }
    return { updated, failed };
  },

  /**
   * A new daily budget. `expectedCurrent` is what the person saw: when Meta has another value now,
   * nothing changes. Amounts are in the currency people read (rupees, not paise).
   */
  async changeDailyBudget(
    scope: ClientScope,
    accountId: string,
    userId: string,
    input: { kind: BudgetKind; id: string; amount: number; expectedCurrent: number }
  ): Promise<{ id: string; dailyBudget: number }> {
    const account = await writeAccount(scope, accountId);
    const { kind, id, amount, expectedCurrent } = input;
    return logged(
      account,
      userId,
      { action: 'budget', level: kind, entityId: id, after: { dailyBudget: amount } },
      async (note, keep) => {
        const next = toMetaMinorUnits(amount, account.currency);
        if (next === null) {
          throw new HttpError(422, budgetAmountHint(account.currency));
        }
        const token = await adsService.requireAccountToken(scope, accountId);
        const lock = `ads:budget:${account.id}:${id}`;
        const taken = 'This budget is being changed right now. Wait a moment.';
        await withLock(lock, taken, async () => {
          const live = await assertEntityInAccount(token, accountId, kind, id);
          note({ entityName: live.name });
          if (live.lifetimeBudget) {
            throw new HttpError(422, 'This has a lifetime budget. Change it in Meta Ads Manager.');
          }
          if (!live.dailyBudget) {
            throw new HttpError(
              422,
              kind === 'campaign'
                ? 'This campaign has no daily budget of its own. Change it on the ad sets.'
                : 'This ad set uses the budget of its campaign. Change it there.'
            );
          }
          const now = fromMetaMinorUnits(live.dailyBudget, account.currency);
          note({ before: { dailyBudget: now } });
          if (toMetaMinorUnits(expectedCurrent, account.currency) !== live.dailyBudget) {
            throw new HttpError(
              409,
              `The daily budget in Meta is ${now} ${account.currency} now. Refresh the page and try again.`,
              { current: now }
            );
          }
          if (next === live.dailyBudget) throw new HttpError(422, 'That is the budget already');

          const lowest = Math.min(now, (await lowestRecentBudget(account, id)) ?? now);
          const highest = lowest * (1 + ADS_MAX_BUDGET_INCREASE);
          // Lowering is always fine, also when the budget is above the limit by now.
          if (next > live.dailyBudget && amount > highest) {
            throw new HttpError(
              422,
              `A daily budget can at most double within 24 hours: up to ${highest} ${account.currency} now. Change more in Meta Ads Manager.`
            );
          }
          // Before the lock goes: the next change reads the old budget from this row.
          await keep();
          await change(account, token, id, { daily_budget: next });
        });
        return { id, dailyBudget: amount };
      }
    );
  },

  async rename(
    scope: ClientScope,
    accountId: string,
    userId: string,
    input: { kind: AdsWriteKind; id: string; name: string }
  ): Promise<{ id: string; name: string }> {
    const account = await writeAccount(scope, accountId);
    const { kind, id, name } = input;
    return logged(
      account,
      userId,
      { action: 'rename', level: kind, entityId: id, after: { name } },
      async (note) => {
        const token = await adsService.requireAccountToken(scope, accountId);
        const live = await assertEntityInAccount(token, accountId, kind, id);
        note({ entityName: live.name, before: { name: live.name } });
        await change(account, token, id, { name });
        return { id, name };
      }
    );
  },

  /**
   * A paused copy with everything under it, next to the original. `note` says what the person has to
   * know about the parts inside.
   */
  async duplicate(
    scope: ClientScope,
    accountId: string,
    userId: string,
    input: { kind: AdsWriteKind; id: string; requestId: string }
  ): Promise<{ id: string; note: string | null }> {
    const account = await writeAccount(scope, accountId);
    const { kind, id } = input;
    return once(account, input, () =>
      logged(
        account,
        userId,
        { action: 'duplicate', level: kind, entityId: id, after: { status: 'PAUSED' } },
        async (note, keep) => {
          const token = await adsService.requireAccountToken(scope, accountId);
          const live = await assertEntityInAccount(token, accountId, kind, id);
          note({ entityName: live.name });

          const sourceParts = await childrenOf(token, accountId, kind, id);
          if (sourceParts.length > MAX_COPY_CHILDREN) {
            throw new HttpError(
              422,
              'This one is too large to copy here. Copy it in Meta Ads Manager.'
            );
          }

          // The copy starts with the budgets of its source, so the limit has to know where they came
          // from. Read before the copy exists: afterwards nothing may fail anymore.
          const lowestOf = async (sourceId: string, budget: number | null) => {
            if (!budget) return undefined;
            const now = fromMetaMinorUnits(budget, account.currency);
            return Math.min(now, (await lowestRecentBudget(account, sourceId)) ?? now);
          };
          const ownLowest = await lowestOf(id, live.dailyBudget);
          const setBudgets: { budget: number | null; lowest: number }[] = [];
          for (const part of sourceParts) {
            const budget = minorUnits(part.daily_budget);
            const lowest = await lowestOf(part.id, budget);
            if (lowest !== undefined) setBudgets.push({ budget, lowest });
          }
          /** Meta does not say which ad set a copied one came from: it has the same budget. */
          const lowestForCopy = (budget: number | null) => {
            if (!budget || !setBudgets.length) return undefined;
            const same = setBudgets.filter((source) => source.budget === budget);
            return Math.min(...(same.length ? same : setBudgets).map((source) => source.lowest));
          };

          const look = 'There may be a paused copy. Look in Meta Ads Manager before you try again.';
          const answer = await send<Record<string, unknown>>(
            account,
            token,
            `${id}/copies`,
            { status_option: 'PAUSED', ...(kind === 'ad' ? {} : { deep_copy: true }) },
            look
          );
          const copy = answer[`copied_${kind}_id`];
          if (typeof copy !== 'string' || !copy) throw new UnsureError(look);
          const created: AdsCreatedObject[] = [{ level: kind, id: copy, dailyBudget: ownLowest }];
          note({ createdIds: created });
          // The copy exists: an error from here on would invite a second one.
          await keep().catch(() => undefined);

          const copied = await childrenOf(token, accountId, kind, copy).catch(() => []);
          for (const { level, id: partId, daily_budget } of copied) {
            created.push({
              level,
              id: partId,
              dailyBudget: lowestForCopy(minorUnits(daily_budget)),
            });
          }
          const paused = await pauseChildren(account, token, copied);
          const complete = copied.length >= sourceParts.length;
          const said = [
            paused.note,
            complete
              ? null
              : 'Could not check that everything in the copy is paused. Look in Meta Ads Manager before you turn it on.',
          ]
            .filter(Boolean)
            .join(' ');
          if (said) note({ error: said.slice(0, 500) });
          if (!complete || !paused.sure) note({ result: 'unsure' });
          return { id: copy, note: said || null };
        }
      )
    );
  },

  /**
   * A complete lead campaign, every part PAUSED. When a step fails, the campaign, ad set and ad made
   * by this call are deleted again; what could not be deleted is named in the error and in the log.
   */
  async createLeadCampaign(
    scope: ClientScope,
    accountId: string,
    userId: string,
    input: AdsLeadCampaignBody
  ): Promise<{ campaignId: string; adsetId: string; adId: string }> {
    const account = await writeAccount(scope, accountId);
    return once(account, input, () =>
      logged(
        account,
        userId,
        {
          action: 'create_lead_campaign',
          level: 'campaign',
          entityId: '',
          entityName: input.name,
          after: {
            status: 'PAUSED',
            dailyBudget: input.dailyBudget,
            formId: input.formId,
            notSpecialCategory: input.notSpecialCategory,
          },
        },
        async (note, keep) => {
          // Everything that can be checked is checked before the first object exists.
          const dailyBudget = toMetaMinorUnits(input.dailyBudget, account.currency);
          if (dailyBudget === null) {
            throw new HttpError(422, budgetAmountHint(account.currency));
          }
          const token = await adsService.requireAccountToken(scope, accountId);
          await requireActiveLeadForm(account, input.pageId, input.formId);
          const bytes = await pictureBytes(scope, account, input.mediaId);

          // First: it runs nothing. It is never deleted, because Meta gives an equal picture that
          // was there before the same hash, and other ads may use that one.
          const upload = await adsGraphPost<{ images?: Record<string, { hash?: string }> }>(
            token,
            `${accountId}/adimages`,
            { bytes },
            accountId
          ).catch((error) => {
            if (error instanceof HttpError) throw error;
            throw new HttpError(502, 'Meta did not take the picture. No campaign was created.');
          });
          const imageHash = Object.values(upload.images ?? {})[0]?.hash;
          if (!imageHash) throw new HttpError(502, 'Meta did not accept the picture.');
          const image: AdsCreatedObject = { level: 'image', id: imageHash };
          note({ createdIds: [image] });

          const created: AdsCreatedObject[] = [];
          const create = async (
            level: AdsCreatedObject['level'],
            edge: string,
            body: Record<string, unknown>
          ): Promise<string> => {
            const look = `There may be a paused ${LABELS[level]} named "${body.name}". Look in Meta Ads Manager before you try again.`;
            const { id } = await send<{ id?: string }>(
              account,
              token,
              `${accountId}/${edge}`,
              body,
              look
            );
            if (!id) throw new UnsureError(look);
            created.push({ level, id });
            note({
              createdIds: [image, ...created],
              ...(level === 'campaign' ? { entityId: id } : {}),
            });
            // After every step, so a crash leaves nothing in Meta that the log does not name.
            await keep();
            return id;
          };

          try {
            const campaignId = await create('campaign', 'campaigns', {
              name: input.name,
              objective: 'OUTCOME_LEADS',
              // The person confirmed this: `notSpecialCategory` is required.
              special_ad_categories: [],
              buying_type: 'AUCTION',
              is_adset_budget_sharing_enabled: false,
              status: 'PAUSED',
            });
            const adsetId = await create('adset', 'adsets', {
              name: `${input.name} - ad set`,
              campaign_id: campaignId,
              daily_budget: dailyBudget,
              billing_event: 'IMPRESSIONS',
              optimization_goal: 'LEAD_GENERATION',
              bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
              destination_type: 'ON_AD',
              promoted_object: { page_id: input.pageId },
              targeting: {
                geo_locations: { countries: input.countries },
                age_min: input.ageMin,
                age_max: input.ageMax,
                // Left out, Meta may show the ad outside the chosen ages.
                targeting_automation: { advantage_audience: 0 },
              },
              status: 'PAUSED',
            });
            const creativeId = await create('creative', 'adcreatives', {
              name: `${input.name} - creative`,
              object_story_spec: {
                page_id: input.pageId,
                link_data: {
                  message: input.message,
                  name: input.headline,
                  image_hash: imageHash,
                  link: 'http://fb.me/',
                  call_to_action: {
                    type: input.button,
                    value: { lead_gen_form_id: input.formId },
                  },
                },
              },
            });
            const adId = await create('ad', 'ads', {
              name: `${input.name} - ad`,
              adset_id: adsetId,
              creative: { creative_id: creativeId },
              status: 'PAUSED',
            });
            return { campaignId, adsetId, adId };
          } catch (error) {
            const campaignId = created.find((item) => item.level === 'campaign')?.id;
            const left = await undo(token, created);
            const kept = created.filter((item) => item.level === 'creative');
            note({ createdIds: [image, ...kept, ...left] });
            if (left.length === 0) {
              // An ad set or ad without a clear answer hangs under the campaign and went with it; a
              // creative does not, but it runs nothing.
              if (campaignId && error instanceof UnsureError) {
                throw new HttpError(
                  502,
                  'Meta gave no clear answer. The parts made so far were deleted again. Try again.'
                );
              }
              throw error;
            }
            note({ result: 'partial' });
            const names = left.map((item) => `${LABELS[item.level]} ${item.id}`).join(', ');
            throw new LeftoverError(
              502,
              `Left in Meta, paused: ${names}. Delete it in Meta Ads Manager. Reason: ${errorText(error)}`
            );
          }
        }
      )
    );
  },

  /** The last changes made here, newest first. */
  async changeLog(scope: ClientScope, accountId: string): Promise<AdsChangeLogItem[]> {
    const account = await writeAccount(scope, accountId);
    const rows = await prisma.adChangeLog.findMany({
      where: { organizationId: account.organizationId, adAccountId: account.id },
      orderBy: { createdAt: 'desc' },
      take: LOG_ROWS,
    });
    const users = await prisma.user.findMany({
      where: {
        id: { in: [...new Set(rows.map((row) => row.userId))] },
        organizationId: account.organizationId,
      },
      select: { id: true, name: true, email: true },
    });
    const names = new Map(users.map((user) => [user.id, user.name || user.email]));
    return rows.map((row) => ({
      id: row.id,
      action: row.action as AdsChangeLogItem['action'],
      level: row.level,
      entityId: row.entityId,
      entityName: row.entityName,
      before: row.before as Record<string, unknown>,
      after: row.after as Record<string, unknown>,
      created: (row.createdIds as AdsCreatedObject[] | null) ?? [],
      result: row.result as AdsChangeLogItem['result'],
      error: row.error,
      createdAt: row.createdAt.toISOString(),
      userName: names.get(row.userId) ?? null,
    }));
  },
};
