import { apiFetch } from '@/shared/lib/fetcher';
import type {
  CallBeat,
  CallCheck,
  CallNumberItem,
  CallPermissionAnswer,
  CallTranscript,
  ClaimedCall,
  RingingCall,
  WhatsAppCallItem,
  WhatsAppCallStatus,
} from '../../types/whatsapp-calls';
import type { WhatsAppChatMessage } from '../../types/whatsapp';
import { forClient, sendJson } from '../inbox.client';

const CALLS_ROUTE = '/api/social/calls';
export const CALL_SETTINGS_ROUTE = '/api/social/whatsapp/call-settings';

const post = <T>(id: string, step: string) =>
  apiFetch<T>(`${CALLS_ROUTE}/${id}/${step}`, { method: 'POST' });

export const callsApi = {
  ringing: () => apiFetch<RingingCall[]>(`${CALLS_ROUTE}/ringing`),
  claim: (id: string) => post<ClaimedCall>(id, 'claim'),
  answer: (id: string, sdp: string) =>
    sendJson<{ status: WhatsAppCallStatus }>(`${CALLS_ROUTE}/${id}/answer`, 'POST', { sdp }),
  start: (conversationId: string, sdp: string) =>
    sendJson<{ id: string }>(CALLS_ROUTE, 'POST', { conversationId, sdp }),
  permission: (conversationId: string) =>
    apiFetch<CallPermissionAnswer>(
      `${CALLS_ROUTE}/permission?${new URLSearchParams({ conversationId })}`
    ),
  askPermission: (conversationId: string) =>
    sendJson<void>(`${CALLS_ROUTE}/permission`, 'POST', { conversationId }),
  transcript: (id: string) => apiFetch<CallTranscript>(`${CALLS_ROUTE}/${id}/transcript`),
  deleteFiles: (id: string) =>
    apiFetch<void>(`${CALLS_ROUTE}/${id}/recording`, { method: 'DELETE' }),
  release: (id: string) => post<void>(id, 'release'),
  beat: (id: string) => post<CallBeat>(id, 'beat'),
  end: (id: string) => post<void>(id, 'end'),
  decline: (id: string, all = false) =>
    sendJson<void>(`${CALLS_ROUTE}/${id}/decline`, 'POST', { all }),
  /** For a page that closes: nothing waits for an answer there. */
  endOnClose: (id: string) => navigator.sendBeacon(`${CALLS_ROUTE}/${id}/end`),
};

export const recordingUrl = (id: string) => `${CALLS_ROUTE}/${id}/recording`;

export type CallSettingsChange = Partial<CallNumberItem['settings']> & { enabled?: boolean };

export const saveCallSettings = (clientId: string, numberId: string, change: CallSettingsChange) =>
  sendJson<CallNumberItem[]>(
    CALL_SETTINGS_ROUTE,
    'PUT',
    { numberId, ...change },
    forClient(clientId)
  );

export const checkCallNumber = (clientId: string, numberId: string) =>
  sendJson<CallCheck>(`${CALL_SETTINGS_ROUTE}/check`, 'POST', { numberId }, forClient(clientId));

export const switchCallingAtMeta = (clientId: string, numberId: string, on: boolean) =>
  sendJson<CallCheck>(`${CALL_SETTINGS_ROUTE}/meta`, 'POST', { numberId, on }, forClient(clientId));

/** 65 seconds as "1:05". */
export function callLength(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}

/** One line for a call in a chat. */
export function callLine({ direction, status, durationSec }: WhatsAppCallItem): string {
  const inbound = direction === 'inbound';
  switch (status) {
    case 'ringing':
    case 'connecting':
      return inbound ? 'Calling now' : 'Ringing';
    case 'answered':
      return 'Call in progress';
    case 'ended':
      return `${inbound ? 'Incoming' : 'Outgoing'} call${durationSec === null ? '' : `, ${callLength(durationSec)}`}`;
    case 'missed':
      return inbound ? 'Missed call' : 'No answer';
    case 'declined':
      return inbound ? 'Declined call' : 'They declined the call';
    case 'failed':
      return 'Call did not connect';
  }
}

export type ChatEvent =
  | (WhatsAppChatMessage & { call?: undefined })
  | { id: string; direction: 'inbound' | 'outbound'; timestamp: string; call: WhatsAppCallItem };

/** Messages and calls of a chat in one row, oldest first. */
export function withCalls(
  messages: WhatsAppChatMessage[],
  calls: WhatsAppCallItem[] = []
): ChatEvent[] {
  if (calls.length === 0) return messages;
  return [
    ...messages,
    ...calls.map((call) => ({
      id: `call-${call.id}`,
      direction: call.direction,
      timestamp: call.startedAt,
      call,
    })),
  ].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}
