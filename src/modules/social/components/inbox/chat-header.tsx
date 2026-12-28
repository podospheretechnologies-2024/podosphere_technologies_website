import { ArrowLeft, MoreHorizontal } from 'lucide-react';
import type { RefObject } from 'react';
import { Button } from '@/shared/components/ui/button';
import { WEBSITE_PLATFORM } from '../../config/website-chat';
import { platformName, type InboxMember } from '../../lib/inbox.client';
import type { InboxThreadDetail } from '../../types/inbox';
import { ChatAvatar } from './chat-avatar';
import { Select } from './inbox-fields';
import { MenuButton, MenuItem } from './menu-button';

export interface ChatHeaderProps {
  chat: InboxThreadDetail;
  /** The people who may open this chat. */
  members: InboxMember[];
  headingRef: RefObject<HTMLHeadingElement | null>;
  busy: boolean;
  onBack: () => void;
  onAssign: (assigneeId: string | null) => void;
  onToggleClosed: () => void;
  onMarkUnread: () => void;
  onTriage: () => void;
  onHide: () => void;
  onRemove: () => void;
  onDetails: () => void;
}

export function ChatHeader({ chat, members, headingRef, busy, ...actions }: ChatHeaderProps) {
  const closed = chat.status === 'closed';
  const isComment = chat.kind === 'comment' && !chat.closedAt;
  // The person may have left the team or lost access since the chat was assigned.
  const assigneeMissing = !members.some((member) => member.id === chat.assigneeId);

  return (
    <header className="border-border flex flex-wrap items-center gap-2 border-b px-3 py-2.5">
      <div className="flex min-w-0 flex-1 basis-52 items-center gap-2.5">
        <button
          type="button"
          onClick={actions.onBack}
          aria-label="Back to chats"
          className="text-muted-foreground hover:text-foreground -ml-1 rounded-full p-1.5 lg:hidden"
        >
          <ArrowLeft className="size-5" aria-hidden />
        </button>
        <ChatAvatar id={chat.id} name={chat.contactName} platform={chat.platform} size="sm" />
        <div className="min-w-0">
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="truncate text-sm font-semibold outline-none"
          >
            {chat.contactName || `${platformName(chat.platform)} user`}
          </h2>
          <p className="text-muted-foreground truncate text-xs">
            {chat.clientName ?? 'No client'}
            {closed && ' · Closed'}
          </p>
        </div>
      </div>
      <div className="flex min-w-0 items-center gap-1.5">
        <Select
          aria-label="Assigned to"
          className="h-8 max-w-36 px-2 text-xs"
          value={chat.assigneeId ?? ''}
          disabled={busy}
          onChange={(event) => actions.onAssign(event.target.value || null)}
        >
          <option value="">Not assigned</option>
          {chat.assigneeId && assigneeMissing && (
            <option value={chat.assigneeId}>{chat.assigneeName ?? 'Someone else'}</option>
          )}
          {members.map((member) => (
            <option key={member.id} value={member.id}>
              {member.name}
            </option>
          ))}
        </Select>
        <Button
          variant="secondary"
          size="sm"
          className="shrink-0"
          disabled={busy}
          onClick={actions.onToggleClosed}
        >
          {closed ? 'Reopen' : 'Close chat'}
        </Button>
        <Button variant="ghost" size="sm" className="xl:hidden" onClick={actions.onDetails}>
          Details
        </Button>
        <MenuButton label="More actions" icon={<MoreHorizontal className="size-4" aria-hidden />}>
          <MenuItem disabled={busy} onClick={actions.onMarkUnread}>
            Mark unread
          </MenuItem>
          {/* Website visitors are not told about an AI service, so it never reads their chats. */}
          {chat.platform !== WEBSITE_PLATFORM && (
            <MenuItem disabled={busy} onClick={actions.onTriage}>
              {chat.aiTriagedAt ? 'Run AI triage again' : 'AI triage'}
            </MenuItem>
          )}
          {isComment && !chat.hiddenAt && (
            <MenuItem disabled={busy} onClick={actions.onHide}>
              Hide comment
            </MenuItem>
          )}
          {isComment && (
            <MenuItem danger disabled={busy} onClick={actions.onRemove}>
              Delete comment
            </MenuItem>
          )}
        </MenuButton>
      </div>
    </header>
  );
}
