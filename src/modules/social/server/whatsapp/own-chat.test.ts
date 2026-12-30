import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('@/shared/lib/prisma', () => ({ prisma: {} }));
vi.mock('../assign/assign-subject', () => ({ findTwinOwners: vi.fn() }));
vi.mock('./whatsapp-chat.repository', () => ({
  whatsappChatRepository: {
    findClientChat: vi.fn(),
    takeUnassigned: vi.fn(),
    takeStarted: vi.fn(),
  },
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
const started = vi.mocked(whatsappChatRepository.takeStarted);

beforeEach(() => {
  vi.resetAllMocks();
});

const chatOf = (assigneeId: string | null) => ({ id: 'chat-2', assigneeId }) as never;

describe('writing to a phone number', () => {
  it('stays open for everyone without the switch', async () => {
    await assertMayWrite(everyone, person);
    await keepStartedChat(everyone, 'a', 'message');
    expect(findChat).not.toHaveBeenCalled();
    expect(twins).not.toHaveBeenCalled();
    expect(started).not.toHaveBeenCalled();
  });

  it('is closed for a chat of someone else, or of nobody', async () => {
    for (const assigneeId of ['other', null]) {
      findChat.mockResolvedValue(chatOf(assigneeId));
      await expect(assertMayWrite(limited, person)).rejects.toMatchObject({ status: 403 });
    }
    findChat.mockResolvedValue(chatOf('me'));
    await assertMayWrite(limited, person);
  });

  it('is closed too when the number is typed without its country code', async () => {
    findChat.mockImplementation(async (_org, waId) =>
      waId === person.waId ? chatOf('other') : null
    );
    twins.mockResolvedValue([]);
    await expect(assertMayWrite(limited, { ...person, waId: '9800000000' })).rejects.toMatchObject({
      status: 403,
    });
  });

  it('is closed without a chat when someone else has a lead with that number', async () => {
    findChat.mockResolvedValue(null);
    twins.mockResolvedValueOnce(['other']);
    await expect(assertMayWrite(limited, person)).rejects.toMatchObject({ status: 403 });
    twins.mockResolvedValueOnce(['me']);
    await assertMayWrite(limited, person);
    twins.mockResolvedValueOnce([]);
    await assertMayWrite(limited, person);
  });

  it('gives them the chat that they start, and the one with their own lead', async () => {
    await keepStartedChat(limited, 'a', 'message');
    expect(started).toHaveBeenCalledWith('message', 'me');
    findChat.mockResolvedValue(chatOf(null));
    await keepLeadChat(limited, person);
    expect(take).toHaveBeenCalledWith('chat-2', 'me');
  });
});

it('the chat of a lead is closed while someone else has it', async () => {
  findChat.mockResolvedValueOnce({ assigneeId: 'other' } as never);
  await expect(assertLeadChatOpen(limited, person)).rejects.toMatchObject({ status: 403 });
  findChat.mockResolvedValueOnce({ assigneeId: null } as never);
  await assertLeadChatOpen(limited, person);
});
