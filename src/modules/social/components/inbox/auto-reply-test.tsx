'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Card } from '@/shared/components/ui/card';
import type { InboxKind, InboxPlatform } from '../../config/inbox';
import { autoPostLabel, errorText, testInboxAutoReply } from '../../lib/inbox.client';
import type { InboxAutoPost, InboxAutoTestInput, InboxAutoTestResult } from '../../types/inbox';
import { CountedTextarea, ErrorLine, Field, Select } from './inbox-fields';

const TEST_TEXT_MAX = 2000;

const OUTCOMES: Record<InboxAutoTestResult['outcome'], string> = {
  reply: 'An automatic reply would go out',
  draft: 'The AI would leave a draft for your team',
  handover: 'A person would take over',
  none: 'No automatic reply',
};

export function AutoReplyTest({ clientId, posts }: { clientId: string; posts: InboxAutoPost[] }) {
  const [input, setInput] = useState<InboxAutoTestInput>({
    text: '',
    kind: 'dm',
    platform: 'instagram',
    firstMessage: true,
    postExternalId: null,
  });
  const [result, setResult] = useState<InboxAutoTestResult | null>(null);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function patch(partial: Partial<InboxAutoTestInput>) {
    setInput((current) => ({ ...current, ...partial }));
    // The old result no longer belongs to what the form says.
    setResult(null);
  }

  async function test() {
    setTesting(true);
    setError(null);
    setResult(null);
    try {
      setResult(
        await testInboxAutoReply(clientId, {
          ...input,
          text: input.text.trim(),
          firstMessage: input.kind === 'dm' && input.firstMessage,
          postExternalId: input.kind === 'comment' ? input.postExternalId : null,
        })
      );
    } catch (err) {
      setError(errorText(err, 'Could not try this message'));
    } finally {
      setTesting(false);
    }
  }

  return (
    <Card>
      <h2 className="text-base font-semibold">Try it</h2>
      <p className="text-muted-foreground mb-4 text-sm">
        Type a message as if you were a customer. Nothing is sent.
      </p>
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          void test();
        }}
      >
        <fieldset disabled={testing} className="space-y-3">
          <Field label="Message">
            <CountedTextarea
              value={input.text}
              maxLength={TEST_TEXT_MAX}
              placeholder="What is the price?"
              onChange={(event) => patch({ text: event.target.value })}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Written as">
              <Select
                value={input.kind}
                onChange={(event) => patch({ kind: event.target.value as InboxKind })}
              >
                <option value="dm">DM</option>
                <option value="comment">Comment</option>
              </Select>
            </Field>
            <Field label="On">
              <Select
                value={input.platform}
                onChange={(event) =>
                  patch({ platform: event.target.value as InboxPlatform, postExternalId: null })
                }
              >
                <option value="instagram">Instagram</option>
                <option value="facebook">Facebook</option>
              </Select>
            </Field>
          </div>
          {input.kind === 'comment' && (
            <Field label="Under">
              <Select
                value={input.postExternalId ?? ''}
                onChange={(event) => patch({ postExternalId: event.target.value || null })}
              >
                <option value="">A post without its own rule</option>
                {posts
                  .filter((post) => post.platform === input.platform)
                  .map((post) => (
                    <option key={post.externalId} value={post.externalId}>
                      {autoPostLabel(post)}
                    </option>
                  ))}
              </Select>
            </Field>
          )}
          {input.kind === 'dm' && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={input.firstMessage}
                onChange={(event) => patch({ firstMessage: event.target.checked })}
                className="accent-primary size-4"
              />
              It is this person’s first message
            </label>
          )}
        </fieldset>
        <Button type="submit" variant="secondary" disabled={testing || !input.text.trim()}>
          {testing ? 'Checking…' : 'See the answer'}
        </Button>
      </form>
      <div aria-live="polite" className="mt-4 empty:mt-0">
        {error && <ErrorLine>{error}</ErrorLine>}
        {result && <TestResult result={result} />}
      </div>
    </Card>
  );
}

function TestResult({ result }: { result: InboxAutoTestResult }) {
  return (
    <div className="border-border space-y-3 rounded-xl border p-3 text-sm">
      <div>
        <p className="font-medium">{OUTCOMES[result.outcome]}</p>
        <p className="text-muted-foreground text-xs">
          {result.ruleName && `Rule: ${result.ruleName}. `}
          {result.explanation}
        </p>
      </div>
      {result.commentText && <Answer label="Public answer" text={result.commentText} />}
      {result.dmText && <Answer label="Private message" text={result.dmText} />}
      <p className="text-muted-foreground text-xs">Nothing is sent.</p>
    </div>
  );
}

function Answer({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <p className="text-muted-foreground mb-1 text-xs">{label}</p>
      <p className="border-primary/60 bg-primary/15 rounded-xl border border-dashed px-3 py-2 [overflow-wrap:anywhere] whitespace-pre-wrap">
        {text}
      </p>
    </div>
  );
}
