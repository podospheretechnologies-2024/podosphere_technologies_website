import type { AgencyChatListItem, AgencyChatPage, ChatFile } from './client-chat';

export interface TeamPerson {
  id: string;
  name: string;
  role: 'OWNER' | 'ADMIN' | 'MEMBER';
}

/** One message to a teammate or group, or one private team note beside a client chat. */
export interface TeamMessage {
  id: string;
  sender: { id: string; name: string };
  /** Plain text. Never render it as HTML. Empty when `removed`. */
  text: string;
  files: ChatFile[];
  /** People mentioned with @, in the order of the list. */
  mentions: { id: string; name: string }[];
  /** The writer took it back. */
  removed: boolean;
  /** The reader wrote it and may still take it back. */
  canRemove: boolean;
  createdAt: string;
}

/** A chat with one teammate, or a group. */
export interface TeamChatListItem {
  id: string;
  kind: 'DIRECT' | 'GROUP';
  /** The other person's name, or the group's name. */
  title: string;
  /** People in the chat, the reader included. */
  memberCount: number;
  unread: number;
  /** An unread message mentions the reader. */
  mentioned: boolean;
  /** Place in the list of a group without a message. */
  createdAt: string;
  last: { senderName: string; text: string; createdAt: string } | null;
}

/** Everything the chat page's list needs, in one answer. */
export interface TeamChatOverview {
  me: TeamPerson;
  /** Active people of the workspace, without the reader, by name. */
  people: TeamPerson[];
  /** Newest first. Direct chats without a message are left out. */
  chats: TeamChatListItem[];
  /** Clients whose unread team notes mention the reader. */
  noteMentions: { clientId: string; count: number }[];
}

export interface TeamChatMemberItem extends TeamPerson {
  isAdmin: boolean;
  /** No longer has an account in this workspace. */
  gone: boolean;
}

export interface TeamChatPage {
  chat: {
    id: string;
    kind: 'DIRECT' | 'GROUP';
    title: string;
    members: TeamChatMemberItem[];
    /** The reader may rename the group and add or remove people. */
    canManage: boolean;
  };
  /** Oldest first. */
  messages: TeamMessage[];
  /** True when there are messages older than the first one here. */
  hasMore: boolean;
}

/** A client chat as the agency sees it: the client's messages plus the team's own notes. */
export interface AgencyChatPageWithNotes extends AgencyChatPage {
  /** Oldest first, from the time span of `messages`. Never sent to the client portal. */
  notes: TeamMessage[];
  /** People who may read these notes, for @. The reader is left out. */
  notePeople: { id: string; name: string }[];
  /**
   * Set when `hasMore`: the `?before=` of the next older page. Usually the first message, but a
   * note when this page holds the most notes allowed, so older notes are always reachable.
   */
  olderFrom?: string | null;
}

export interface SendTeamMessageInput {
  text: string;
  /** Tokens from the upload route. */
  files: string[];
  /** User ids. */
  mentions: string[];
}

/** One line in the page's list of chats. */
export type ChatListRow =
  | { type: 'client'; item: AgencyChatListItem; noteMentions: number }
  | { type: 'team'; item: TeamChatListItem };

/** Number on the menu entry. */
export interface ChatUnread {
  /** Unread client messages plus unread messages in direct chats and groups plus mentions in notes. */
  total: number;
}
