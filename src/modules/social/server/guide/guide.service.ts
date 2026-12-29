import 'server-only';
import { z } from 'zod';
import { getAccess } from '@/shared/server/access';
import {
  canViewAds,
  singleAssignedCustomerId,
  type ClientScope,
} from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { assertRateLimitOf } from '@/shared/server/rate-limit';
import { GUIDE_LIMITS, guidePageEntry, guidePlace, visibleGuideEntries } from '../../config/guide';
import type { GuideAnswer, GuideStatus } from '../../types/guide';
import { aiSettingsService } from '../ai/ai-settings.service';
import { askAI, costFromTokenSums } from '../ai/claude.client';
import { planService } from '../billing/plan.service';
import {
  cleanGuideAnswer,
  GuideAnswerFormat,
  guideInput,
  guideTask,
  guideTokens,
} from './guide.prompt';

export const guideQuestionSchema = z.object({
  question: z
    .string()
    .trim()
    .min(3, 'Write a question first.')
    .max(GUIDE_LIMITS.question, `Keep the question under ${GUIDE_LIMITS.question} characters.`),
  /** The open page, path and query. Used only to name the page. */
  path: z.string().max(300).default(''),
  language: z.enum(['en', 'hi']),
});
export type GuideQuestion = z.infer<typeof guideQuestionSchema>;

/** Only what this person can open, so the AI cannot name a page they may not see. */
async function entriesFor(scope: ClientScope) {
  const access = await getAccess();
  return { access, entries: visibleGuideEntries(access.role, canViewAds(access, scope)) };
}

function openPlace(path: string, entries: Parameters<typeof guidePageEntry>[0]): string | null {
  const [pathname, query = ''] = path.split('?', 2);
  const entry = guidePageEntry(entries, pathname, new URLSearchParams(query));
  return entry && guidePlace(entry);
}

const planHasAi = (organizationId: string) =>
  planService.assertFeature(organizationId, 'ai').then(
    () => true,
    (error) => {
      if (error instanceof HttpError) return false;
      throw error;
    }
  );

export const guideService = {
  /** Free questions need a client, because its key and its budget pay for them. */
  async status(scope: ClientScope): Promise<GuideStatus> {
    if (
      !singleAssignedCustomerId(scope) ||
      !(await planHasAi(scope.organizationId)) ||
      !(await aiSettingsService.isTextConfigured(scope))
    ) {
      return { aiReady: false, askUsd: 0, clientKey: false };
    }
    const [{ model }, { entries }, clientKey] = await Promise.all([
      aiSettingsService.resolveTextConfig(scope),
      entriesFor(scope),
      aiSettingsService.isClientOwnedTextConfigured(scope),
    ]);
    return { aiReady: true, askUsd: costFromTokenSums(model, guideTokens(entries)), clientKey };
  },

  /** Nothing is stored but the usage row of `askAI`. */
  async ask(scope: ClientScope, { question, path, language }: GuideQuestion): Promise<GuideAnswer> {
    if (!singleAssignedCustomerId(scope))
      throw new HttpError(400, 'Pick one client at the top first. Then you can ask freely.');
    await planService.assertFeature(scope.organizationId, 'ai');
    if (!(await aiSettingsService.isTextConfigured(scope)))
      throw new HttpError(
        409,
        'Free questions need an AI key for this client. An owner or admin adds it on the AI assistant page.'
      );
    const { access, entries } = await entriesFor(scope);
    await assertRateLimitOf(
      `guide-ask:${access.user.id}`,
      GUIDE_LIMITS.asks,
      GUIDE_LIMITS.askWindowSeconds,
      'You asked many questions in the last hour. Look through the list, or ask again a little later.'
    );
    const raw = await askAI({
      scope,
      feature: 'guide',
      schema: GuideAnswerFormat,
      task: guideTask(language),
      input: guideInput(entries, { question, place: openPlace(path, entries) }),
      effort: 'low',
      brandKit: 'omit',
    });
    return cleanGuideAnswer(raw, entries);
  },
};
