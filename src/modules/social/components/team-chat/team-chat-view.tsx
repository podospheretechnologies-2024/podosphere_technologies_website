'use client';

import { Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { useChatPage, useMarkRead } from '../../hooks/use-client-chat';
import {
  loadOlderChat,
  withNewestPage,
  withOlderPage,
  withSentMessage,
  type MessagePages,
} from '../../lib/client-chat.client';
import {
  asRemoved,
  isGone,
  peopleCount,
  removeTeamMessage,
  teamChatRoute,
} from '../../lib/team-chat.client';
import type { TeamChatOverview, TeamChatPage, TeamMessage } from '../../types/team-chat';
import { ChatLog } from '../client-chat/chat-log';
import type { ChatDrafts } from '../client-chat/composer-form';
import { ChatGone, ChatHeader, LOG_CLASS } from './chat-frame';
import { ChatPersonAvatar } from './chat-person-avatar';
import { MembersDialog } from './members-dialog';
import { TeamComposer } from './team-composer';
import { TeamMessageBubble } from './thread-bubble';
import { ThreadTimeline } from './thread-timeline';

interface TeamChatViewProps {
  /** Give the component this as its key, so chats never mix. */
  chatId: string;
  meId?: string;
  people: TeamChatOverview['people'];
  drafts: ChatDrafts;
  /** After messages were read or sent or the group changed, to refresh the list. */
  onChange: () => void;
  onLeft: () => void;
}

/** A chat with one teammate, or a group. */
export function TeamChatView({
  chatId,
  meId,
  people,
  drafts,
  onChange,
  onLeft,
}: TeamChatViewProps) {
  const route = teamChatRoute(chatId);
  const { data, error, mutate } = useChatPage<TeamChatPage>(route);
  const page = data?.chat.id === chatId ? data : undefined;
  const [shown, setShown] = useState<MessagePages<TeamMessage> | null>(null);
  const [membersOpen, setMembersOpen] = useState(false);

  useEffect(() => {
    if (!page) return;
    const { messages, hasMore } = page;
    setShown((current) => withNewestPage(current, { messages, hasMore }));
  }, [page]);

  const messages = shown?.messages ?? [];
  const newest = messages.at(-1);
  useMarkRead(
    route,
    meId && messages.findLast(({ sender, removed }) => sender.id !== meId && !removed)?.id,
    onChange
  );

  if (isGone(error)) return <ChatGone error={error} />;

  const chat = page?.chat;
  const isGroup = chat?.kind === 'GROUP';
  const others = chat?.members.filter((member) => member.id !== meId) ?? [];
  const alone = chat?.kind === 'DIRECT' && others.every((member) => member.gone);

  function changed() {
    void mutate();
    onChange();
  }

  return (
    <>
      <ChatHeader
        avatar={
          chat && (
            <ChatPersonAvatar
              id={chat.id}
              name={chat.title}
              kind={isGroup ? 'group' : 'person'}
              size="sm"
            />
          )
        }
        title={chat?.title ?? 'Chat'}
        subtitle={chat && (isGroup ? 'Group, only for its members' : 'Only you two see this')}
        action={
          chat &&
          isGroup && (
            <Button
              variant="secondary"
              size="sm"
              className="shrink-0"
              onClick={() => setMembersOpen(true)}
            >
              <Users className="size-3.5" aria-hidden />
              {peopleCount(chat.members.length)}
            </Button>
          )
        }
      />
      <ChatLog
        loaded={shown !== null}
        error={error}
        empty={messages.length === 0}
        emptyText="No messages yet. Write the first one below."
        hasMore={shown?.hasMore ?? false}
        newestId={newest?.id}
        keepPlace={{ newestIsOwn: newest?.sender.id === meId }}
        loadOlder={async () => {
          const oldest = messages[0];
          if (!oldest) return;
          const older = await loadOlderChat<TeamChatPage>(route, oldest.id);
          setShown((current) => current && withOlderPage(current, older));
        }}
        className={LOG_CLASS}
        statusClassName="px-3 py-1 sm:px-4"
      >
        <ThreadTimeline
          entries={messages}
          runOf={(message) => message.sender.id}
          render={(message, startsRun) => (
            <TeamMessageBubble
              message={message}
              meId={meId}
              startsRun={startsRun}
              onRemove={async (id) => {
                await removeTeamMessage(route, id);
                setShown(
                  (current) => current && { ...current, messages: asRemoved(current.messages, id) }
                );
                changed();
              }}
            />
          )}
        />
      </ChatLog>
      {alone && (
        <p className="border-border text-muted-foreground border-t p-3 text-sm">
          {chat.title} is no longer in this workspace, so you cannot write here.
        </p>
      )}
      {chat && !alone && (
        <TeamComposer
          route={route}
          people={others.filter((member) => !member.gone)}
          label="Message"
          placeholder={
            isGroup
              ? `Write to ${chat.title}. Use @ to mention someone.`
              : `Write to ${chat.title}…`
          }
          sendLabel="Send"
          enterSends
          drafts={drafts}
          className="border-border border-t p-3"
          onSent={(message) => {
            setShown((current) => withSentMessage(current, message));
            changed();
          }}
        />
      )}
      {chat && isGroup && (
        <MembersDialog
          open={membersOpen}
          chat={chat}
          meId={meId}
          people={people}
          onClose={() => setMembersOpen(false)}
          onChanged={changed}
          onLeft={onLeft}
        />
      )}
    </>
  );
}
