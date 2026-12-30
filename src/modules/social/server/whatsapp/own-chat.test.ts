import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('@/shared/lib/prisma', () => ({ prisma: {} }));
vi.mock('../assign/assign-subject', () => ({ findTwinOwners: vi.fn() }));
vi.mock('./whatsapp-chat.repository', () => ({
  whatsappChatRepository: { findClientChat: vi.fn(), takeUnassigned: vi.fn() },
}));

import type { ClientScope } from '@/shared/server/client-scope';
import { findTwinOwners } from '../assign/assign-subject';
import { assertLeadChatOpen, assertMayWrite, keepLeadChat, keepStartedChat } from './own-chat';
import { whatsappChatRepository } from './whatsapp-chat.repository';

const everyone: ClientScope = { organizationId: 'org', customerIds: ['a'] };
const limited: ClientScope = {
  ...everyone,
  viewer: { userId: 'me', restricted: [{ customerId: 'a', seeUnassigned: false }] },
};
const person = { customerId: 'a', waId: '919800000000' };
const twins = vi.mocked(findTwinOwners);
const findChat = vi.mocked(whatsappChatRepository.findClientChat);
const take = vi.mocked(whatsappChatRepository.takeUnassigned);

beforeEach(() => {
  vi.resetAllMocks();
});

describe('writing to a phone number', () => {
  it('stays open for everyone without the switch', async () => {
    await assertMayWrite(everyone, person, { assigneeId: 'other' });
    await keepStartedChat(everyone, 'a', 'chat');
    expect(twins).not.toHaveBeenCalled();
    expect(take).not.toHaveBeenCalled();
  });

  it('is closed for a chat of someone else, or of nobody', async () => {
    for (const assigneeId of ['other', null]) {
      await expect(assertMayWrite(limited, person, { assigneeId })).rejects.toMatchObject({
        status: 403,
      });
    }
    await assertMayWrite(limited, person, { assigneeId: 'me' });
  });

  it('is closed without a chat when someone else has a lead with that number', async () => {
    twins.mockResolvedValueOnce(['other']);
    await expect(assertMayWrite(limited, person, null)).rejects.toMatchObject({ status: 403 });
    twins.mockResolvedValueOnce(['me']);
    await assertMayWrite(limited, person, null);
    twins.mockResolvedValueOnce([]);
    await assertMayWrite(limited, person, null);
  });

  it('gives them the chat that they start, or it would be out of their sight', async () => {
    await keepStartedChat(limited, 'a', 'chat');
    findChat.mockResolvedValue({ id: 'chat-2' } as never);
    await keepLeadChat(limited, person);
    expect(take.mock.calls).toEqual([
      ['chat', 'me'],
      ['chat-2', 'me'],
    ]);
  });
});

it('the chat of a lead is closed while someone else has it', async () => {
  findChat.mockResolvedValueOnce({ assigneeId: 'other' } as never);
  await expect(assertLeadChatOpen(limited, person)).rejects.toMatchObject({ status: 403 });
  findChat.mockResolvedValueOnce({ assigneeId: null } as never);
  await assertLeadChatOpen(limited, person);
});
