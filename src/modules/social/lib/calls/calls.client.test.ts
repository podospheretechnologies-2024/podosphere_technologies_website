import { describe, expect, it } from 'vitest';
import type { WhatsAppCallItem } from '../../types/whatsapp-calls';
import type { WhatsAppChatMessage } from '../../types/whatsapp';
import { callLine, withCalls } from './calls.client';
import { isDue } from './ring-poll';

const call = (partial: Partial<WhatsAppCallItem> = {}): WhatsAppCallItem => ({
  id: '1',
  direction: 'inbound',
  status: 'ended',
  startedAt: '2026-01-01T10:05:00.000Z',
  durationSec: 65,
  person: 'Mia',
  recording: null,
  transcript: null,
  summary: null,
  ...partial,
});

it('says in a chat what became of a call', () => {
  expect(callLine(call())).toBe('Incoming call, 1:05');
  expect(callLine(call({ status: 'missed', durationSec: null }))).toBe('Missed call');
  expect(callLine(call({ status: 'missed', direction: 'outbound' }))).toBe('No answer');
  expect(callLine(call({ status: 'declined' }))).toBe('Declined call');
});

it('puts calls between the messages by their time', () => {
  const message = (id: string, timestamp: string) =>
    ({ id, timestamp, direction: 'inbound' }) as WhatsAppChatMessage;
  const messages = [
    message('a', '2026-01-01T10:00:00.000Z'),
    message('b', '2026-01-01T10:10:00.000Z'),
  ];
  expect(withCalls(messages, [call()]).map(({ id }) => id)).toEqual(['a', 'call-1', 'b']);
  expect(withCalls(messages)).toBe(messages);
});

describe('asking for ringing calls', () => {
  it('every 3 seconds, and every 5 in the background', () => {
    expect(isDue(10_000, 8_000, false)).toBe(false);
    expect(isDue(11_000, 8_000, false)).toBe(true);
    expect(isDue(11_000, 8_000, true)).toBe(false);
    expect(isDue(13_000, 8_000, true)).toBe(true);
  });
});
