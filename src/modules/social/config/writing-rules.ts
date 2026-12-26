/** Rules the AI learned from edits and rejections; see server/ai/writing-rules.learn.ts. */
export const WRITING_RULES_API_ROUTE = '/api/social/ai/writing-rules';

export const WRITING_RULE_MAX_LENGTH = 160;
/** Rules in use that go into a prompt, newest first. */
export const WRITING_RULES_IN_PROMPT = 20;
/** Dismissed rules that can be brought back on the screen, the latest first. */
export const WRITING_RULES_DISMISSED_SHOWN = 30;
