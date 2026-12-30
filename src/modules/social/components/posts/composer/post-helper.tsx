'use client';

import dayjs from 'dayjs';
import { Check, Sparkles, Undo2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import useSWR, { useSWRConfig } from 'swr';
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
  keepInLibrary,
  suggestForPost,
} from '../../../lib/post-helper.client';
import type { ChannelItem } from '../../../types/integration';
import type { PostMedia } from '../../../types/post';
import type { PostHelperState, PostSuggestion } from '../../../types/post-helper';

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
  /** Puts the alt text in this post. */
  onAlt: (mediaId: string, alt: string) => void;
}

interface Made {
  clientId: string;
  result: Omit<PostHelperState, 'instant'>;
}

/** Suggestions for this post. A tap puts one in, and nothing is saved before the post is saved. */
export function PostHelper(props: PostHelperProps) {
  const { channels, group } = props;
  const [open, setOpen] = useState(false);
  /** Of a post that is not saved yet, so that it is not in the cache for the next new post. */
  const [unsaved, setUnsaved] = useState<Made | null>(null);
  const { mutate } = useSWRConfig();
  const clientIds = new Set(channels.map((channel) => channel.customer?.id ?? ''));
  const [clientId] = clientIds.size === 1 ? clientIds : [''];

  // Looked up before the panel is opened only for a saved post, to show that something waits.
  const url = clientId ? postHelperUrl('', clientId, group ? { group } : {}) : null;
  const { data, error } = useSWR<PostHelperState>(open || group ? url : null, fetcher, {
    revalidateOnFocus: false,
  });
  const state =
    data && !group && unsaved?.clientId === clientId ? { ...data, ...unsaved.result } : data;

  // The client and address of the click: the channels can change before the AI answers.
  function keep(madeFor: string, address: string, suggestion: PostSuggestion) {
    const result = { suggestion, madeAt: new Date().toISOString(), outdated: false, asked: false };
    if (!group) setUnsaved({ clientId: madeFor, result });
    else {
      void mutate<PostHelperState>(address, (old) => old && { ...old, ...result }, {
        revalidate: false,
      });
    }
  }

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
          {open ? 'Hide' : state?.suggestion ? 'Ready' : 'Show'}
        </span>
      </button>
      {open && (
        <div className="border-border space-y-3 border-t p-3">
          {!clientId ? (
            <Note>
              {channels.length === 0
                ? 'Select a channel first.'
                : clientIds.size === 1
                  ? 'This channel has no client yet. Give it one on the Clients page first.'
                  : 'Suggestions are written for one client. Select channels of one client only.'}
            </Note>
          ) : error && !state ? (
            <p role="alert" className="text-danger text-xs">
              {error instanceof Error ? error.message : 'Could not load the suggestions'}
            </p>
          ) : !state || !url ? (
            <Note>Loading…</Note>
          ) : (
            <HelperPanel
              key={clientId}
              {...props}
              clientId={clientId}
              state={state}
              onMade={(suggestion) => keep(clientId, url, suggestion)}
              onAsked={() => mutate(url)}
            />
          )}
        </div>
      )}
    </section>
  );
}

interface PostText {
  content: string;
  firstComment: string;
}

function HelperPanel({
  clientId,
  state,
  onMade,
  onAsked,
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
  onMade: (suggestion: PostSuggestion) => void;
  onAsked: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The text before and after the last tap; undo is offered until somebody types. */
  const [last, setLast] = useState<{ before: PostText; after: PostText } | null>(null);
  const canUndo = last?.after.content === content && last.after.firstComment === firstComment;
  const onHold = isOnHold(content) || isOnHold(firstComment);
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
      onMade(
        await suggestForPost(clientId, {
          group,
          content,
          integrationIds: channels.map((channel) => channel.id),
          media,
        })
      );
    });
  const ask = () =>
    run(async () => {
      if (!group) return;
      await askForPost(clientId, group);
      await onAsked();
    });

  function put(next: Partial<PostText>) {
    const before = { content, firstComment };
    const after = { ...before, ...next };
    setLast({ before, after });
    onContent(after.content);
    onFirstComment(after.firstComment);
  }

  const { text, tags } = splitHashtags(content);
  const pictures = media.filter((item) => item.type === 'image');

  return (
    <>
      {onHold ? (
        <Note>Finish the [HOLD] part of the post first.</Note>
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
            {canUndo && (
              <Button
                variant="ghost"
                size="sm"
                disabled={disabled}
                onClick={() => {
                  onContent(last.before.content);
                  onFirstComment(last.before.firstComment);
                  setLast(null);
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
          {suggestion.altTexts.map(({ mediaId, text: alt }) => {
            const index = pictures.findIndex((item) => item.id === mediaId);
            const picture = pictures[index];
            if (!picture) return null;
            return (
              <Suggestion
                key={picture.id}
                title={
                  pictures.length > 1
                    ? `Description of picture ${index + 1} (alt text)`
                    : 'Description of the picture (alt text)'
                }
                why="Read out to people who cannot see the picture on Instagram, Facebook, Threads and LinkedIn."
                isIn={picture.alt === alt}
                action="Use in this post and the library"
                disabled={locked}
                onUse={() =>
                  void run(async () => {
                    // The post has it either way, so it can always be saved.
                    onAlt(picture.id, alt);
                    await keepInLibrary(clientId, picture.id, alt);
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
