import { cn } from '@/shared/lib/cn';
import {
  INBOX_AUTO_COMMENT_MAX,
  INBOX_AUTO_DM_MAX,
  type InboxAutoReplyWith,
} from '../../config/inbox';
import { autoRuleTexts, INBOX_AUTO_NOTES_MAX } from '../../lib/inbox.client';
import type { SaveInboxAutoRuleInput } from '../../types/inbox';
import { REPLY_WITH_LABELS } from './auto-rule-summary';
import { CountedTextarea, Field } from './inbox-fields';

const ANSWERS: { value: InboxAutoReplyWith; hint: string }[] = [
  { value: 'ai_draft', hint: 'Recommended. Nothing goes out until someone on your team sends it.' },
  { value: 'text', hint: 'Sends exactly what you write here.' },
  {
    value: 'ai_send',
    hint: 'Be careful: nobody checks the answer first. The AI only uses the brand kit and the notes below, and leaves a draft when it is not sure.',
  },
];

function dmHint({ source, replyWith }: SaveInboxAutoRuleInput): string {
  const afterComment = 'Sent once in private to the person who commented';
  if (source === 'dm') return 'The answer to the DM.';
  if (source === 'comment') return `${afterComment}.`;
  return replyWith === 'text'
    ? `The answer to a DM. For a comment: ${afterComment.toLowerCase()}.`
    : `Only for comments. ${afterComment}.`;
}

/** The part of the rule form that says what the person gets. */
export function AutoRuleAnswer({
  form,
  patch,
}: {
  form: SaveInboxAutoRuleInput;
  patch: (partial: Partial<SaveInboxAutoRuleInput>) => void;
}) {
  const shows = autoRuleTexts(form);
  const dmRequired = form.replyWith === 'text' && form.source !== 'comment';

  return (
    <>
      <fieldset className="space-y-2">
        <legend className="mb-1.5 text-sm font-medium">What it answers</legend>
        {ANSWERS.map(({ value, hint }) => (
          <label
            key={value}
            className={cn(
              'flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-sm',
              form.replyWith === value ? 'border-primary bg-primary/10' : 'border-border'
            )}
          >
            <input
              type="radio"
              name="replyWith"
              value={value}
              checked={form.replyWith === value}
              onChange={() => patch({ replyWith: value })}
              className="accent-primary mt-0.5 size-4 shrink-0"
            />
            <span>
              <span className="font-medium">{REPLY_WITH_LABELS[value]}</span>
              <span
                className={cn(
                  'block text-xs',
                  value === 'ai_send' ? 'text-warning' : 'text-muted-foreground'
                )}
              >
                {hint}
              </span>
            </span>
          </label>
        ))}
      </fieldset>

      {shows.comment && (
        <Field label="Public answer under the comment" hint="Everyone can see it.">
          <CountedTextarea
            value={form.commentText ?? ''}
            maxLength={INBOX_AUTO_COMMENT_MAX}
            placeholder="Thanks for asking! We sent you the details in a message."
            onChange={(event) => patch({ commentText: event.target.value })}
          />
        </Field>
      )}
      {shows.dm && (
        <Field
          label={dmRequired ? 'Private message' : 'Private message (optional)'}
          hint={dmHint(form)}
        >
          <CountedTextarea
            value={form.dmText ?? ''}
            maxLength={INBOX_AUTO_DM_MAX}
            placeholder="Hi! Here are the details you asked for."
            onChange={(event) => patch({ dmText: event.target.value })}
          />
        </Field>
      )}
      {shows.aiNotes && (
        <Field
          label="Notes for the AI (optional)"
          hint="Facts and rules it may use, such as prices, delivery areas or what it must not say."
        >
          <CountedTextarea
            value={form.aiNotes ?? ''}
            maxLength={INBOX_AUTO_NOTES_MAX}
            placeholder="We deliver all over India in 3 to 5 days."
            onChange={(event) => patch({ aiNotes: event.target.value })}
          />
        </Field>
      )}
    </>
  );
}
