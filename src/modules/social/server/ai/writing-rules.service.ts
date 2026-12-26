import 'server-only';
import { z } from 'zod';
import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import {
  scopeWhereRequired,
  singleAssignedCustomerId,
  type ClientScope,
} from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { WRITING_RULE_MAX_LENGTH, WRITING_RULES_IN_PROMPT } from '../../config/writing-rules';
import type {
  WritingRuleItem,
  WritingRuleSource,
  WritingRulesResponse,
} from '../../types/writing-rule';
import { shorten } from './weekly-plan.learning';
import { writingRulesTask } from './writing-rules.prompt';

const SOURCE_TEXT_LENGTH = 90;
const NEWEST_DECISION_FIRST = [{ decidedAt: 'desc' }, { createdAt: 'desc' }] as const;

export const writingRuleChangeSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('use') }),
  z.object({ action: z.literal('dismiss') }),
  z.object({
    action: z.literal('edit'),
    rule: z
      .string()
      .transform((text) => text.replace(/\s+/g, ' ').trim())
      .pipe(
        z
          .string()
          .min(1, 'Write the rule first')
          .max(
            WRITING_RULE_MAX_LENGTH,
            `A rule can have at most ${WRITING_RULE_MAX_LENGTH} characters`
          )
      ),
  }),
]);
export type WritingRuleChange = z.infer<typeof writingRuleChangeSchema>;

function groupsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((group) => typeof group === 'string') : [];
}

/** One source per post, also when it went to several channels. Deleted posts are left out. */
async function loadSources(
  organizationId: string,
  customerId: string,
  groups: string[]
): Promise<Map<string, WritingRuleSource>> {
  if (groups.length === 0) return new Map();
  const posts = await prisma.socialPost.findMany({
    where: {
      organizationId,
      customerId,
      group: { in: [...new Set(groups)] },
      parentPostId: null,
      deletedAt: null,
    },
    select: {
      group: true,
      content: true,
      publishDate: true,
      integration: { select: { name: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
  return new Map(
    posts.map((post) => [
      post.group,
      {
        group: post.group,
        channelName: post.integration.name,
        publishDate: post.publishDate.toISOString(),
        text: shorten(post.content, SOURCE_TEXT_LENGTH),
      },
    ])
  );
}

export const writingRulesService = {
  /** For the agency only: nothing of this may be shown in the client portal. */
  async list(scope: ClientScope): Promise<WritingRulesResponse> {
    const { organizationId } = scope;
    const customerId = singleAssignedCustomerId(scope);
    if (!customerId) return { suggested: [], inUse: [] };

    const load = (status: 'SUGGESTED' | 'APPROVED') =>
      prisma.socialWritingRule.findMany({
        where: { organizationId, customerId, status },
        orderBy: [...NEWEST_DECISION_FIRST],
        select: { id: true, rule: true, reason: true, sourceGroups: true },
      });
    const [suggested, inUse] = await Promise.all([load('SUGGESTED'), load('APPROVED')]);
    const sources = await loadSources(
      organizationId,
      customerId,
      [...suggested, ...inUse].flatMap((row) => groupsOf(row.sourceGroups))
    );
    const toItem = ({ sourceGroups, ...row }: (typeof suggested)[number]): WritingRuleItem => ({
      ...row,
      sources: groupsOf(sourceGroups).flatMap((group) => sources.get(group) ?? []),
    });
    return { suggested: suggested.map(toItem), inUse: inUse.map(toItem) };
  },

  async change(
    scope: ClientScope,
    id: string,
    change: WritingRuleChange,
    userId: string
  ): Promise<void> {
    const where = {
      ...scopeWhereRequired(scope),
      id,
      status: {
        in:
          change.action === 'use'
            ? ['SUGGESTED' as const]
            : ['SUGGESTED' as const, 'APPROVED' as const],
      },
    };
    const row = await prisma.socialWritingRule.findFirst({
      where,
      select: { customerId: true, rule: true, status: true },
    });
    const decided = { decidedById: userId, decidedAt: new Date() };
    const { count } = row
      ? await prisma.socialWritingRule.updateMany({
          where,
          data:
            change.action === 'edit'
              ? { rule: change.rule }
              : { ...decided, status: change.action === 'use' ? 'APPROVED' : 'DISMISSED' },
        })
      : { count: 0 };
    if (!row || count === 0) {
      throw new HttpError(404, 'This rule was changed or removed in the meantime.');
    }
    await logAudit({
      action: `writing_rule.${change.action}`,
      targetType: 'social_writing_rule',
      targetId: id,
      metadata: {
        customerId: row.customerId,
        before: row.status,
        rule: change.action === 'edit' ? change.rule : row.rule,
        ...(change.action === 'edit' ? { oldRule: row.rule } : {}),
      },
    });
  },

  /**
   * Lines for a prompt that writes posts of one client. Not part of the shared system prompt of
   * `claude.client`, because the portal chat and the automatic inbox replies use that one too.
   */
  async promptLines(scope: ClientScope): Promise<string[]> {
    const customerId = singleAssignedCustomerId(scope);
    if (!customerId) return [];
    try {
      const rows = await prisma.socialWritingRule.findMany({
        where: { organizationId: scope.organizationId, customerId, status: 'APPROVED' },
        orderBy: [...NEWEST_DECISION_FIRST],
        take: WRITING_RULES_IN_PROMPT,
        select: { rule: true },
      });
      return writingRulesTask(rows.map((row) => row.rule));
    } catch (error) {
      console.error('[writing-rules] could not load the rules in use', error);
      return []; // A post without the preferences is better than no post.
    }
  },
};
