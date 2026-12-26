/** A post the rule was learned from. */
export interface WritingRuleSource {
  group: string;
  channelName: string;
  publishDate: string;
  text: string;
}

export interface WritingRuleItem {
  id: string;
  rule: string;
  reason: string;
  sources: WritingRuleSource[];
}

export interface WritingRulesResponse {
  suggested: WritingRuleItem[];
  /** The newest first: only the first `WRITING_RULES_IN_PROMPT` are given to the AI. */
  inUse: WritingRuleItem[];
}
