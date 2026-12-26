import 'server-only';
import { createHash } from 'node:crypto';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { askClaude } from './claude.client';
import type { PlanFeedback } from './weekly-plan.history';
import {
  LEARN_RULES_TASK,
  LearnedRulesFormat,
  learnRulesInput,
  limitFeedback,
  pickNewRules,
  toFeedbackItems,
  type FeedbackItem,
} from './writing-rules.prompt';

const LEARN_ACTION = 'ai.writing_rules_learned';
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);
/** Once a week. A day less than that, as the weekly run does not start at the exact same second. */
const MIN_DAYS_BETWEEN_RUNS = 6;
const MIN_NEW_FEEDBACK = 2;
/** Longer than edits and rejections are looked back at (weekly-plan.history). */
const LAST_RUN_LOOKBACK_DAYS = 90;
const MAX_SEEN = 400;
/** For the check for repeats, newest first. */
const MAX_KNOWN_RULES = 500;

/** Stands for one edit or rejection. A post that is edited again counts as new. */
function feedbackKey(item: FeedbackItem): string {
  const text = item.kind === 'edit' ? item.edit.after : item.rejection.reason;
  return createHash('sha256')
    .update(JSON.stringify([item.kind, item.group, text]))
    .digest('hex')
    .slice(0, 16);
}

/**
 * The audit log remembers when the AI last looked and what it saw. Keys instead of the date of the
 * newest item: an edit only counts once its post is approved, which can be after a newer one.
 */
async function loadLastRun(organizationId: string, customerId: string) {
  const row = await prisma.auditLog.findFirst({
    where: {
      organizationId,
      action: LEARN_ACTION,
      targetId: customerId,
      createdAt: { gte: daysAgo(LAST_RUN_LOOKBACK_DAYS) },
    },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true, metadata: true },
  });
  const run = row?.metadata as { seen?: unknown; failed?: unknown } | null | undefined;
  return {
    at: row?.createdAt ?? null,
    seen: Array.isArray(run?.seen) ? run.seen.map(String) : [],
    failed: run?.failed === true,
  };
}

/** The budget is reached, the AI is busy or the key is wrong: nothing was asked, nor paid. */
function wasNotAsked(error: unknown): boolean {
  return error instanceof HttpError && (error.status === 429 || error.status === 503);
}

async function saveRun(
  organizationId: string,
  customerId: string,
  run: { seen: string[]; suggested: number; failed?: boolean }
) {
  await prisma.auditLog.create({
    data: {
      organizationId,
      action: LEARN_ACTION,
      targetType: 'social_customer',
      targetId: customerId,
      metadata: { customerId, ...run },
    },
  });
}

async function learn(organizationId: string, customerId: string, feedback: PlanFeedback) {
  const lastRun = await loadLastRun(organizationId, customerId);
  if (lastRun.at && lastRun.at > daysAgo(MIN_DAYS_BETWEEN_RUNS)) return;

  const seenBefore = new Set(lastRun.seen);
  const all = toFeedbackItems(feedback.edits.edits, feedback.rejections);
  const items = limitFeedback(all.filter((item) => !seenBefore.has(feedbackKey(item))));
  if (items.length < MIN_NEW_FEEDBACK) return;

  const known = await prisma.socialWritingRule.findMany({
    where: { organizationId, customerId },
    orderBy: { createdAt: 'desc' },
    take: MAX_KNOWN_RULES,
    select: { rule: true, status: true },
  });

  // With the older ones, for when a part of the feedback could not be read this time.
  const seen = [...new Set([...all.map(feedbackKey), ...lastRun.seen])].slice(0, MAX_SEEN);

  let rules: ReturnType<typeof pickNewRules>;
  try {
    const answer = await askClaude({
      scope: { organizationId, customerIds: [customerId] },
      feature: 'writing-rules',
      schema: LearnedRulesFormat,
      task: LEARN_RULES_TASK,
      input: learnRulesInput(items, known),
      effort: 'low',
    });
    rules = pickNewRules(LearnedRulesFormat.parse(answer), items, known);
  } catch (error) {
    // Not again this week. Next week the same feedback gets one more chance, but no more than that:
    // an AI that cannot handle it would be asked, and paid, every week.
    const failed = !wasNotAsked(error);
    await saveRun(organizationId, customerId, {
      seen: failed && lastRun.failed ? seen : lastRun.seen,
      suggested: 0,
      failed,
    });
    throw error;
  }

  // First the run: when saving the rules fails, the AI is not asked (and paid) a second time.
  await saveRun(organizationId, customerId, { seen, suggested: rules.length });
  if (rules.length > 0) {
    await prisma.socialWritingRule.createMany({
      data: rules.map((rule) => ({ organizationId, customerId, ...rule })),
    });
  }
}

/**
 * Before the weekly plan of a client: lets the AI suggest writing rules from new edits and
 * rejections. The plan does not use them until someone of the agency approves them.
 * Returns how many suggestions of this week wait for a decision; never throws.
 */
export async function learnWritingRules(
  organizationId: string,
  customerId: string,
  feedback: PlanFeedback
): Promise<number> {
  try {
    await learn(organizationId, customerId, feedback);
  } catch (error) {
    console.error(`[writing-rules] could not learn rules for client ${customerId}`, error);
  }
  try {
    // Counted instead of returned by `learn`, so a retry of the plan still tells the team.
    return await prisma.socialWritingRule.count({
      where: {
        organizationId,
        customerId,
        status: 'SUGGESTED',
        createdAt: { gte: daysAgo(MIN_DAYS_BETWEEN_RUNS) },
      },
    });
  } catch (error) {
    console.error(`[writing-rules] could not count rules of client ${customerId}`, error);
    return 0;
  }
}
