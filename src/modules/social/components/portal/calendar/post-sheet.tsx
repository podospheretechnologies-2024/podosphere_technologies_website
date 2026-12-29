'use client';

import { useEffect, useRef, useState } from 'react';
import { cn } from '@/shared/lib/cn';
import { WORKING_ON_CHANGE } from '../../../config/portal-post-states';
import { noteWithSlide } from '../../../lib/client-notes';
import { channelNames, formatDayTime, providerLabel } from '../../../lib/portal-calendar';
import type { PortalPostItem } from '../../../types/portal-content';
import { PostChangesPanel } from '../../posts/post-changes-panel';
import { PostActions, type Decision } from './post-actions';
import { PostPreviewTabs } from './post-preview-tabs';
import { PostStateMark } from './post-state-mark';

interface PostSheetProps {
  item: PortalPostItem;
  now: string;
  timeZone: string;
  canAct: boolean;
  /** Why the client sees this post again. */
  notice?: string;
  onChanged: () => void;
  onStale: (notice: string) => void;
}

function whenText(item: PortalPostItem, now: string, timeZone: string): string {
  const when = formatDayTime(timeZone, item.date);
  const past = Date.parse(item.date) <= Date.parse(now);
  switch (item.state) {
    case 'published':
      return `Went out on ${when}.`;
    case 'approved':
    case 'planned':
      return past ? `Planned for ${when}. It is not out yet.` : `Will go out on ${when}.`;
    case 'delayed':
      return `Was planned for ${when}. It is delayed, and your team is on it.`;
    case 'checking':
      return `Was planned for ${when}. Your team is checking it.`;
    case 'changes_asked':
      return item.working
        ? `${WORKING_ON_CHANGE}. You will see the new version here when they send it.`
        : `Was planned for ${when}. It is on hold while your team works on your change.`;
    case 'needs_you':
      return past
        ? `Planned for ${when}, which has passed. It goes out only after you approve it, and you will see the new time here.`
        : `Planned for ${when}. It goes out only after you approve it.`;
  }
}

/** Everything about one post: how it looks, when it goes out, and the client's decision. */
export function PostSheet({
  item,
  now,
  timeZone,
  canAct,
  notice,
  onChanged,
  onStale,
}: PostSheetProps) {
  const [notes, setNotes] = useState(item.notes);
  const [decision, setDecision] = useState<Decision | null>(null);
  const decisionRef = useRef<HTMLParagraphElement>(null);
  const otherNotes = notes.filter(
    (note) => note.at !== item.decidedAt && note.at !== item.changes?.asked?.at
  );

  // The buttons are gone after a decision, so the keyboard goes on from the answer.
  useEffect(() => {
    if (decision) decisionRef.current?.focus();
  }, [decision]);

  const links = item.channels.filter((channel) => channel.permalink);

  return (
    // One column on phones, without a box around the second half: the bar with the buttons can
    // only stay in view inside the box it is in.
    <div
      className={cn(
        'flex min-w-0 flex-col gap-4',
        !item.working && 'md:grid md:grid-cols-2 md:gap-6'
      )}
    >
      {!item.working && <PostPreviewTabs item={item} />}

      <div className="min-w-0 max-md:contents md:space-y-4">
        <div className="space-y-2">
          {(!decision || decision.state) && (
            <PostStateMark state={decision?.state ?? item.state} className="text-sm" />
          )}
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
          {decision?.unsent && (
            <div className="border-border rounded-lg border px-4 py-3 text-sm">
              <p className="font-medium">Not sent. Copy it if you still need it:</p>
              <p className="mt-1 break-words whitespace-pre-wrap">{decision.unsent}</p>
            </div>
          )}
          <p className="text-sm">
            <span className="text-muted-foreground">
              {item.state === 'needs_you' ? 'Applies to: ' : 'Channels: '}
            </span>
            {channelNames(item.channels)}
          </p>
        </div>

        {item.changes && !decision && (
          <PostChangesPanel
            changes={item.changes}
            viewer="client"
            formatDate={(date) => formatDayTime(timeZone, date)}
          />
        )}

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
                  <p className="break-words whitespace-pre-wrap">
                    {noteWithSlide(note.text, note.slide)}
                  </p>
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
              notice={notice}
              onNotes={setNotes}
              onDecided={setDecision}
              onChanged={onChanged}
              onStale={onStale}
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
