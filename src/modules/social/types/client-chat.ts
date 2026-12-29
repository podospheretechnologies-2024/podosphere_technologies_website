import type { PortalAccessLevel } from '../config/portal-tabs';

export type ChatSide = 'AGENCY' | 'CLIENT';

export interface ChatFile {
  /** A route that checks who asks. Files from before that have the address of the public file. */
  url: string;
  name: string;
  mimeType: string;
  size: number;
}

/** Answer of the upload route. The token is what a message sends, never a URL. */
export interface UploadedChatFile {
  token: string;
  file: Omit<ChatFile, 'url'>;
}

export interface ChatMessage {
  id: string;
  from: ChatSide;
  senderName: string;
  /** Plain text. Never render it as HTML. */
  text: string;
  files: ChatFile[];
  /** The post or request the message is about. */
  about: { kind: 'post' | 'request'; label: string } | null;
  createdAt: string;
}

export interface ChatPage {
  /** Whose chat this is (the client's id), so two chats are never shown as one. */
  chatId?: string;
  /** Oldest first. */
  messages: ChatMessage[];
  /** True when there are messages older than the first one here. */
  hasMore: boolean;
}

/** What the agency sees next to the thread. */
export interface AgencyChatPage extends ChatPage {
  client: {
    id: string;
    name: string;
    /** Level of the client's Chat tab. */
    tab: PortalAccessLevel;
    /** Active portal logins. With none, nobody can read the chat. */
    logins: number;
  };
  canManagePortal: boolean;
}

export interface AgencyChatListItem {
  clientId: string;
  clientName: string;
  tab: PortalAccessLevel;
  unread: number;
  last: { from: ChatSide; senderName: string; text: string; createdAt: string } | null;
}

export interface SendChatInput {
  text: string;
  files: string[];
  postGroup?: string;
  requestId?: string;
}
