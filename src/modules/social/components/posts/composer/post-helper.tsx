'use client';

import dayjs from 'dayjs';
import { Check, Sparkles, Undo2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import useSWR from 'swr';
import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import { fetcher } from '@/shared/lib/fetcher';
import { isOnHold } from '../../../config/hold';
import {
  hasAllTags,
  hashtagsToComment,
  hasKeyword,
  putCaption,
  putHashtags,
  putLine,
  putOpening,
  splitHashtags,
} from '../../../lib/post-helper';
import {
  askForPost,
  postHelperUrl,
  saveAltText,
  suggestForPost,
} from '../../../lib/post-helper.client';
import type { ChannelItem } from '../../../types/integration';
import type { PostMedia } from '../../../types/post';
import type { PostHelperState } from '../../../types/post-helper';

interface PostHelperProps {
  /** Post group, or null for a post that is not saved yet. */
  group: string | null;
  channels: ChannelItem[];
  content: string;
  media: PostMedia[];
  firstComment: string;
  supportsFirstComment: boolean;
  disabled?: boolean;
  onContent: (content: string) => void;
  onFirstComment: (comment: string) => void;
  onAlt: (mediaId: string, alt: string) => void;
}

/** Suggestions for this post. A tap puts one in, and nothing is saved before the post is saved. */
export function PostHelper(props: PostHelperProps) {
  const { channels, group } = props;
  const [open, setOpen] = useState(false);
  const clientIds = new Set(channels.map((channel) => channel.customer?.id ?? ''));
  const [clientId] = clientIds.size === 1 ? clientIds : [''];

  // Looked up before the panel is opened only for a saved post, to show that something waits.
  const { data, error, mutate } = useSWR<PostHelperState>(
    clientId && (open || group) ? postHelperUrl('', clientId, group ? { group } : {}) : null,
    fetcher,
    { revalidateOnFocus: false }
  );

  return (
    <section className="border-border bg-surface rounded-lg border">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm font-medium"
      >
        <Sparkles className="text-ai size-4 shrink-0" />
        <span className="min-w-0 flex-1">Caption, keywords and hashtag suggestions</span>
        <span className="text-muted-foreground text-xs font-normal">
          {open ? 'Hide' : data?.suggestion ? 'Ready' : 'Show'}
        </span>
      </button>
      {open && (
        <div className="border-border space-y-3 border-t p-3">
          {!clientId ? (
            <Note>
              {channels.length === 0
                ? 'Select a channel first.'
                : 'Suggestions are written for one client. Select channels of one client only.'}
            </Note>
          ) : error && !data ? (
            <p role="alert" className="text-danger text-xs">
              {error instanceof Error ? error.message : 'Could not load the suggestions'}
            </p>
          ) : !data ? (
            <Note>Loading…</Note>
          ) : (
            <HelperPanel {...props} clientId={clientId} state={data} reload={mutate} />
          )}
        </div>
      )}
    </section>
  );
}

function HelperPanel({
  clientId,
  state,
  reload,
  group,
  channels,
  content,
  media,
  firstComment,
  supportsFirstComment,
  disabled,
  onContent,
  onFirstComment,
  onAlt,
}: PostHelperProps & {
  clientId: string;
  state: PostHelperState;
  reload: (data?: PostHelperState, options?: { revalidate: boolean }) => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The text before the last tap. */
  const [before, setBefore] = useState<{ content: string; firstComment: string } | null>(null);
  const onHold = isOnHold(content);
  const { suggestion } = state;
  const locked = busy || Boolean(disabled) || onHold;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  const suggest = () =>
    run(async () => {
      const made = await suggestForPost(clientId, {
        group,
        content,
        integrationIds: channels.map((channel) => channel.id),
        media,
      });
      await reload(
        {
          ...state,
          suggestion: made,
          madeAt: new Date().toISOString(),
          outdated: false,
          asked: false,
        },
        { revalidate: false }
      );
    });
  const ask = () =>
    run(async () => {
      if (!group) return;
      await askForPost(clientId, group);
      await reload();
    });

  function put(next: { content?: string; firstComment?: string }) {
    setBefore({ content, firstComment });
    if (next.content !== undefined) onContent(next.content);
    if (next.firstComment !== undefined) onFirstComment(next.firstComment);
  }

  const { text, tags } = splitHashtags(content);
  const pictures = media.filter((item) => item.type === 'image');

  return (
    <>
      {onHold ? (
        <Note>Finish the [HOLD] part of the text first.</Note>
      ) : state.instant ? (
        <Button
          variant="ai"
          size="sm"
          disabled={locked || !content.trim()}
          onClick={() => void suggest()}
        >
          <Sparkles className="size-3.5" />
          {busy ? 'Thinking…' : suggestion ? 'Suggest again' : 'Suggest'}
        </Button>
      ) : (
        <div className="space-y-2">
          <Note>
            Suggestions do not come at once for this client, because it has no AI key yet. Claude
            writes them in rounds, and every upcoming post without suggestions is in the next round.
          </Note>
          {!group ? (
            <Note>Save this post as a draft to include it.</Note>
          ) : state.asked ? (
            <Note>Asked. This post comes first in the next round.</Note>
          ) : (
            <Button variant="secondary" size="sm" disabled={locked} onClick={() => void ask()}>
              {suggestion ? 'Ask for new ones' : 'Ask for this post first'}
            </Button>
          )}
        </div>
      )}
      {state.instant && !content.trim() && (
        <Note>Write the idea or a first version, then press Suggest.</Note>
      )}
      {error && (
        <p role="alert" className="text-danger text-xs">
          {error}
        </p>
      )}

      {suggestion && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-muted-foreground min-w-0 flex-1 text-xs">
              {state.madeAt && `Made on ${dayjs(state.madeAt).format('D MMM, h:mm A')}. `}
              {state.outdated && 'The text changed since then. '}
              AI can be wrong, so read before you use it.
            </p>
            {before && (
              <Button
                variant="ghost"
                size="sm"
                disabled={disabled}
                onClick={() => {
                  onContent(before.content);
                  onFirstComment(before.firstComment);
                  setBefore(null);
                }}
              >
                <Undo2 className="size-3.5" />
                Undo
              </Button>
            )}
          </div>

          {suggestion.opening && (
            <Suggestion
              title="Better first line"
              why={suggestion.opening.why}
              isIn={text.trimStart().startsWith(suggestion.opening.text)}
              action="Use as first line"
              disabled={locked}
              onUse={() => put({ content: putOpening(content, suggestion.opening!.text) })}
            >
              {suggestion.opening.text}
            </Suggestion>
          )}
          {suggestion.caption && (
            <Suggestion
              title="Full caption"
              why={suggestion.caption.why}
              isIn={text.trim() === suggestion.caption.text}
              action="Replace the caption"
              disabled={locked}
              onUse={() => put({ content: putCaption(content, suggestion.caption!.text) })}
            >
              {suggestion.caption.text}
            </Suggestion>
          )}
          {suggestion.keywords && (
            <Suggestion
              title="Keywords for search"
              why={suggestion.keywords.why}
              isIn={Boolean(suggestion.keywords.line) && text.includes(suggestion.keywords.line)}
              action={suggestion.keywords.line ? 'Add this sentence' : null}
              disabled={locked}
              onUse={() => put({ content: putLine(content, suggestion.keywords!.line) })}
            >
              <span className="mb-2 flex flex-wrap gap-1.5">
                {suggestion.keywords.words.map((word) => {
                  const isThere = hasKeyword(content, word);
                  return (
                    <span
                      key={word}
                      title={isThere ? 'In your text' : 'Not in your text yet'}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs',
                        isThere ? 'border-success/40 text-success' : 'border-border'
                      )}
                    >
                      {isThere && <Check className="size-3" aria-hidden />}
                      {word}
                      {isThere && <span className="sr-only">(in your text)</span>}
                    </span>
                  );
                })}
              </span>
              {suggestion.keywords.line}
            </Suggestion>
          )}
          {suggestion.hashtags && (
            <Suggestion
              title="Hashtags"
              why={suggestion.hashtags.why}
              isIn={hasAllTags(tags, suggestion.hashtags.tags)}
              action={tags ? 'Replace the hashtags' : 'Add to caption'}
              disabled={locked}
              onUse={() => put({ content: putHashtags(content, suggestion.hashtags!.tags) })}
              extra={
                supportsFirstComment && !hasAllTags(firstComment, suggestion.hashtags.tags) ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={locked}
                    title="Takes the hashtags at the end of the caption out"
                    onClick={() =>
                      put({
                        content: putHashtags(content, []),
                        firstComment: hashtagsToComment(firstComment, suggestion.hashtags!.tags),
                      })
                    }
                  >
                    Put in first comment instead
                  </Button>
                ) : null
              }
            >
              {suggestion.hashtags.tags.join(' ')}
            </Suggestion>
          )}
          {suggestion.firstComment && supportsFirstComment && (
            <Suggestion
              title="First comment"
              why={suggestion.firstComment.why}
              isIn={splitHashtags(firstComment).text === suggestion.firstComment.text}
              action="Use as first comment"
              disabled={locked}
              onUse={() =>
                put({ firstComment: putCaption(firstComment, suggestion.firstComment!.text) })
              }
            >
              {suggestion.firstComment.text}
            </Suggestion>
          )}
          {suggestion.altTexts.map((alt, index) => {
            const picture = pictures[index];
            if (!alt || !picture) return null;
            return (
              <Suggestion
                key={picture.id}
                title={
                  pictures.length > 1
                    ? `Description of picture ${index + 1} (alt text)`
                    : 'Description of the picture (alt text)'
                }
                why="Read out to people who cannot see the picture on Facebook, Threads and LinkedIn."
                isIn={picture.alt === alt}
                action="Save on the picture"
                disabled={locked}
                onUse={() =>
                  void run(async () => {
                    await saveAltText(clientId, picture.id, alt);
                    onAlt(picture.id, alt);
                  })
                }
              >
                {alt}
              </Suggestion>
            );
          })}
        </>
      )}
    </>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground text-xs">{children}</p>;
}

function Suggestion({
  title,
  why,
  isIn,
  action,
  extra,
  disabled,
  onUse,
  children,
}: {
  title: string;
  why: string;
  /** It is in the post already. */
  isIn: boolean;
  /** Null when there is nothing to put in. */
  action: string | null;
  extra?: ReactNode;
  disabled: boolean;
  onUse: () => void;
  children: ReactNode;
}) {
  return (
    <div className="border-border space-y-2 rounded-lg border p-3">
      <p className="text-xs font-semibold">{title}</p>
      <div className="text-sm break-words whitespace-pre-line">{children}</div>
      {why && <p className="text-muted-foreground text-xs">Why: {why}</p>}
      <div className="flex flex-wrap gap-2">
        {action && (
          <Button variant="secondary" size="sm" disabled={disabled || isIn} onClick={onUse}>
            {isIn && <Check className="size-3.5" />}
            {isIn ? 'In the post' : action}
          </Button>
        )}
        {extra}
      </div>
    </div>
  );
}
