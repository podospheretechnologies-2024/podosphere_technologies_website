'use client';

import { useState } from 'react';
import { mentionedIds, sendTeamMessage, type MentionPerson } from '../../lib/team-chat.client';
import type { TeamMessage } from '../../types/team-chat';
import { ComposerForm, type ChatDrafts } from '../client-chat/composer-form';
import { MentionField } from './mention-field';

interface TeamComposerProps {
  /** A team chat, or the notes of a client. */
  route: string;
  people: MentionPerson[];
  label: string;
  placeholder: string;
  sendLabel: string;
  enterSends?: boolean;
  drafts: ChatDrafts;
  className?: string;
  fieldClassName?: string;
  onSent: (message: TeamMessage) => void;
}

/** Writes to teammates: a team chat or a private note. Never to a client. */
export function TeamComposer({
  route,
  people,
  label,
  placeholder,
  sendLabel,
  enterSends,
  drafts,
  className,
  fieldClassName,
  onSent,
}: TeamComposerProps) {
  const [picked, setPicked] = useState<string[]>([]);

  return (
    <ComposerForm
      route={route}
      label={label}
      placeholder={placeholder}
      sendLabel={sendLabel}
      drafts={drafts}
      hint={enterSends ? 'Enter to send, Shift + Enter for a new line' : undefined}
      compact
      className={className}
      field={(field) => (
        <MentionField
          {...field}
          people={people}
          enterSends={enterSends}
          className={fieldClassName}
          onPick={(id) => setPicked((current) => [...current, id])}
        />
      )}
      send={(input) =>
        sendTeamMessage(route, { ...input, mentions: mentionedIds(input.text, people, picked) })
      }
      onSent={(message) => {
        setPicked([]);
        onSent(message);
      }}
    />
  );
}
