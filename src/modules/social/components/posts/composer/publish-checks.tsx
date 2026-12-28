import { CircleAlert, Info } from 'lucide-react';
import {
  threadPublishNotes,
  threadPublishProblem,
  type PublishRuleItem,
} from '../../../config/publish-rules';
import type { ChannelItem } from '../../../types/integration';

type CheckedChannel = Pick<ChannelItem, 'id' | 'name' | 'providerIdentifier'> & {
  /** The post's extra fields for this channel, e.g. the title of a YouTube video. */
  options?: PublishRuleItem['options'];
};

function problemOf(
  { providerIdentifier, options }: CheckedChannel,
  items: readonly PublishRuleItem[]
): string | null {
  return threadPublishProblem(
    providerIdentifier,
    items.map((item, index) => (index === 0 ? { ...item, options } : item))
  );
}

/** First reason a channel would refuse the post, worded like the server says it. */
export function firstProblem(
  channels: readonly CheckedChannel[],
  items: readonly PublishRuleItem[]
): string | null {
  for (const channel of channels) {
    const problem = problemOf(channel, items);
    if (problem) return `${channel.name}: ${problem}`;
  }
  return null;
}

/** What still stops this post from going out, and what is only good to know. */
export function PublishChecks({
  channels,
  items,
}: {
  channels: readonly CheckedChannel[];
  items: readonly PublishRuleItem[];
}) {
  // An empty post would only show what everyone knows: it still needs a picture.
  if (!items[0]?.media.length) return null;

  const problems = channels.flatMap((channel) => {
    const text = problemOf(channel, items);
    return text ? [{ key: channel.id, text: `${channel.name}: ${text}` }] : [];
  });
  const notes = [
    ...new Set(
      channels.flatMap((channel) => threadPublishNotes(channel.providerIdentifier, items))
    ),
  ];
  if (problems.length === 0 && notes.length === 0) return null;

  return (
    <div role="status" className="space-y-2 text-sm">
      {problems.length > 0 && (
        <div className="border-danger/40 bg-danger/10 text-danger space-y-1 rounded-lg border p-3">
          <p className="flex items-center gap-2 font-medium">
            <CircleAlert className="size-4 shrink-0" />
            Fix this before it can be sent or scheduled
          </p>
          <ul className="list-inside list-disc space-y-1">
            {problems.map((problem) => (
              <li key={problem.key}>{problem.text}.</li>
            ))}
          </ul>
        </div>
      )}
      {notes.length > 0 && (
        <div className="border-border bg-surface-muted/40 text-muted-foreground space-y-1 rounded-lg border p-3">
          <p className="text-foreground flex items-center gap-2 font-medium">
            <Info className="size-4 shrink-0" />
            Good to know
          </p>
          <ul className="list-inside list-disc space-y-1">
            {notes.map((note) => (
              <li key={note}>{note}.</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
