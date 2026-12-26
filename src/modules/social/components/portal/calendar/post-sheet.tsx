'use client';

import { useEffect, useRef, useState } from 'react';
import { channelNames, formatDayTime, providerLabel } from '../../../lib/portal-calendar';
import type { PortalPostItem } from '../../../types/portal-content';
import { PostActions, type Decision } from './post-actions';
import { PostPreviewTabs } from './post-preview-tabs';
import { PostStateMark } from './post-state-mark';

interface PostSheetProps {
  item: PortalPostItem;
  now: string;
  timeZone: string;
  canAct: boolean;
  onChanged: () => void;
}

function whenText(item: PortalPostItem, now: string, timeZone: string): string {
  const when = formatDayTime(timeZone, item.date);
  const past = Date.parse(item.date) <= Date.parse(now);
  switch (item.state) {
    case 'published':
      return `Went out on ${when}.`;
    case 'approved':
      return past ? `Planned for ${when}. It is not out yet.` : `Will go out on ${when}.`;
    case 'changes_asked':
      return `Was planned for ${when}. It will not go out until you approve the new version.`;
    case 'needs_you':
      return past
        ? `Planned for ${when}, which has passed. It goes out only after you approve it, and you will see the new time here.`
        : `Planned for ${when}. It goes out only after you approve it.`;
  }
}

/** Everything about one post: how it looks, when it goes out, and the client's decision. */
export function PostSheet({ item, now, timeZone, canAct, onChanged }: PostSheetProps) {
  const [notes, setNotes] = useState(item.notes);
  const [decision, setDecision] = useState<Decision | null>(null);
  const decisionRef = useRef<HTMLParagraphElement>(null);
  const otherNotes = notes.filter((note) => note.at !== item.decidedAt);

  // The buttons are gone after a decision, so the keyboard goes on from the answer.
  useEffect(() => {
    if (decision) decisionRef.current?.focus();
  }, [decision]);

  const links = item.channels.filter((channel) => channel.permalink);

  return (
    <div className="grid min-w-0 gap-6 md:grid-cols-2">
      <PostPreviewTabs item={item} />

      <div className="min-w-0 space-y-4">
        <div className="space-y-2">
          <PostStateMark state={decision?.state ?? item.state} className="text-sm" />
          {decision ? (
            <p
              ref={decisionRef}
              tabIndex={-1}
              role="status"
              className="bg-surface-muted rounded-lg px-4 py-3 text-sm font-medium outline-none"
            >
              {decision.text}
            </p>
          ) : (
            <p className="text-sm">{whenText(item, now, timeZone)}</p>
          )}
          <p className="text-sm">
            <span className="text-muted-foreground">
              {item.state === 'needs_you' ? 'Applies to: ' : 'Channels: '}
            </span>
            {channelNames(item.channels)}
          </p>
        </div>

        {item.reason && (
          <div className="bg-surface-muted rounded-lg px-4 py-3 text-sm">
            <p className="font-medium">You asked for a change</p>
            <p className="mt-1 break-words whitespace-pre-wrap">{item.reason}</p>
            {item.decidedAt && (
              <p className="text-muted-foreground mt-1 text-xs">
                {formatDayTime(timeZone, item.decidedAt)}
              </p>
            )}
          </div>
        )}

        {otherNotes.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Your notes</h3>
            <ul className="space-y-2">
              {otherNotes.map((note) => (
                <li
                  key={`${note.at}-${note.text.slice(0, 12)}`}
                  className="bg-surface-muted rounded-lg px-3 py-2 text-sm"
                >
                  <p className="break-words whitespace-pre-wrap">{note.text}</p>
                  <p className="text-muted-foreground mt-1 text-xs">
                    {formatDayTime(timeZone, note.at)}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        )}

        {links.map((channel, index) => (
          <a
            key={`${channel.provider}-${index}`}
            href={channel.permalink}
            target="_blank"
            rel="noopener noreferrer"
            className="block text-sm font-medium underline underline-offset-2"
          >
            Open on {providerLabel(channel.provider)}
          </a>
        ))}

        {item.state === 'needs_you' &&
          !decision &&
          (canAct && item.group ? (
            <PostActions
              item={{ ...item, group: item.group }}
              now={now}
              timeZone={timeZone}
              onNotes={setNotes}
              onDecided={setDecision}
              onChanged={onChanged}
            />
          ) : (
            <p className="text-muted-foreground text-sm">
              You can look at this post here. Ask the team if you want to approve posts yourself.
            </p>
          ))}
      </div>
    </div>
  );
}
