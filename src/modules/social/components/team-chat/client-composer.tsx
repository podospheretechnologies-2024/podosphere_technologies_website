'use client';

import { Lock } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/shared/lib/cn';
import { clientChatRoute, clientNotesRoute } from '../../lib/team-chat.client';
import type { ChatMessage } from '../../types/client-chat';
import type { AgencyChatPageWithNotes, TeamMessage } from '../../types/team-chat';
import { ChatComposer, type ChatAbout } from '../client-chat/chat-composer';
import type { ChatDrafts } from '../client-chat/composer-form';
import { TeamComposer } from './team-composer';

type Mode = 'reply' | 'note';

interface ClientComposerProps {
  client: AgencyChatPageWithNotes['client'];
  notePeople: AgencyChatPageWithNotes['notePeople'];
  about?: ChatAbout;
  drafts: ChatDrafts;
  onSent: (message: ChatMessage) => void;
  onNote: (note: TeamMessage) => void;
}

/**
 * Two separate forms, one to the client and one to the team, each with its own text, files and
 * route. Only a click on the switch changes which one is shown.
 */
export function ClientComposer({
  client,
  notePeople,
  about,
  drafts,
  onSent,
  onNote,
}: ClientComposerProps) {
  const chatOff = client.tab === 'off';
  const [mode, setMode] = useState<Mode>(chatOff ? 'note' : 'reply');
  const isNote = mode === 'note';

  return (
    <div
      className={cn('border-border border-t p-3', isNote && 'border-amber-500/50 bg-amber-500/10')}
    >
      <div
        role="group"
        aria-label="Who gets this"
        className="border-border bg-surface mb-2 grid grid-cols-2 gap-1 rounded-xl border p-1"
      >
        <button
          type="button"
          aria-pressed={!isNote}
          disabled={chatOff}
          onClick={() => setMode('reply')}
          className={cn(
            'min-h-9 rounded-lg px-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50',
            isNote
              ? 'text-muted-foreground hover:bg-surface-muted hover:text-foreground'
              : 'bg-primary text-primary-foreground'
          )}
        >
          Reply to client
        </button>
        <button
          type="button"
          aria-pressed={isNote}
          onClick={() => setMode('note')}
          className={cn(
            'flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-2 text-sm font-medium transition',
            isNote
              ? 'bg-amber-400 text-black'
              : 'text-muted-foreground hover:bg-surface-muted hover:text-foreground'
          )}
        >
          <Lock className="size-3.5" aria-hidden />
          Team note
        </button>
      </div>

      <div hidden={isNote}>
        <p className="text-muted-foreground mb-2 text-xs">
          {chatOff
            ? 'The Chat tab of this client is off, so you can only write team notes.'
            : `${client.name} sees this in their portal.`}
        </p>
        {/* Stays in place when the tab goes off, so nothing typed is lost. */}
        <div hidden={chatOff}>
          <ChatComposer
            route={clientChatRoute(client.id)}
            placeholder={`Write to ${client.name}…`}
            sendLabel="Send to client"
            about={about}
            drafts={drafts}
            compact
            className=""
            onSent={onSent}
          />
        </div>
      </div>
      <div hidden={!isNote}>
        <p className="text-warning mb-2 flex items-center gap-1 text-xs font-semibold">
          <Lock className="size-3" aria-hidden />
          Only your team sees this
        </p>
        <TeamComposer
          route={clientNotesRoute(client.id)}
          people={notePeople}
          label="Team note"
          placeholder="Write a note for your team. Use @ to mention someone."
          sendLabel="Add note"
          drafts={drafts}
          fieldClassName="border-amber-500/50"
          onSent={onNote}
        />
      </div>
    </div>
  );
}
