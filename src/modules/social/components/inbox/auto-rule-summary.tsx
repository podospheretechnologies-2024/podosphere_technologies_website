import type {
  InboxAutoReplyWith,
  InboxAutoSource,
  InboxAutoTrigger,
  InboxAutoWhen,
} from '../../config/inbox';
import { autoPostLabel, platformName } from '../../lib/inbox.client';
import type { InboxAutoPost, InboxAutoRuleItem } from '../../types/inbox';

export const TRIGGER_LABELS: Record<InboxAutoTrigger, string> = {
  keyword: 'When someone writes one of these words',
  first_message: 'On the first message',
  any: 'On any other message',
};

export const SOURCE_LABELS: Record<InboxAutoSource, string> = {
  both: 'Comments and DMs',
  comment: 'Comments',
  dm: 'DMs',
};

export const WHEN_LABELS: Record<InboxAutoWhen, string> = {
  always: 'At any time',
  open_hours: 'In working hours',
  closed_hours: 'Outside working hours',
};

export const REPLY_WITH_LABELS: Record<InboxAutoReplyWith, string> = {
  text: 'Fixed text',
  ai_draft: 'AI writes a draft, a person sends it',
  ai_send: 'AI answers by itself',
};

/** A rule in plain words: what starts it, where, and what it answers. */
export function AutoRuleSummary({
  rule,
  posts,
}: {
  rule: InboxAutoRuleItem;
  posts: InboxAutoPost[];
}) {
  const post = posts.find((item) => item.externalId === rule.postExternalId);
  const where = [
    SOURCE_LABELS[rule.source],
    rule.platform ? platformName(rule.platform) : 'Instagram and Facebook',
    WHEN_LABELS[rule.when],
  ].join(', ');

  return (
    <div className="text-muted-foreground space-y-0.5 text-xs [overflow-wrap:anywhere]">
      <p>
        {TRIGGER_LABELS[rule.trigger]}
        {rule.trigger === 'keyword' && `: ${rule.keywords.join(', ')}`}
      </p>
      <p>{where}</p>
      {rule.postExternalId && (
        <p>Only under this post: {post ? autoPostLabel(post) : 'not in the list any more'}</p>
      )}
      <p className="text-foreground">
        {rule.replyWith === 'text'
          ? [
              rule.commentText && `In public: “${rule.commentText}”`,
              rule.dmText && `In private: “${rule.dmText}”`,
            ]
              .filter(Boolean)
              .join(' ')
          : REPLY_WITH_LABELS[rule.replyWith]}
      </p>
      {rule.handOver && <p>Then a person takes over</p>}
    </div>
  );
}
