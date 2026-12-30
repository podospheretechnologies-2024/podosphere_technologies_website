import 'server-only';
import type { WhatsAppConversation } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import type { ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { isRestricted, mayOpenOwn } from '@/shared/server/own-scope';
import { findTwinOwners } from '../assign/assign-subject';
import { whatsappChatRepository } from './whatsapp-chat.repository';

const notYours = () =>
  new HttpError(
    403,
    'You see only your own chats, and this person’s chat is not yours. Ask an owner or admin.'
  );

interface Person {
  customerId: string | null;
  waId: string;
}

/**
 * Before a person writes to a phone number: with only their own chats in sight, they may not reach
 * someone else's customer by typing the number. `chat` is the client's chat with that number.
 */
export async function assertMayWrite(
  scope: ClientScope,
  { customerId, waId }: Person,
  chat: Pick<WhatsAppConversation, 'assigneeId'> | null
): Promise<void> {
  if (!isRestricted(scope, customerId)) return;
  if (chat) {
    if (!mayOpenOwn(scope, { customerId, assigneeId: chat.assigneeId })) throw notYours();
    return;
  }
  const { organizationId, viewer } = scope;
  const owners = await findTwinOwners(prisma, { organizationId, customerId, waId });
  if (owners.length > 0 && !owners.includes(viewer!.userId)) throw notYours();
}

const findLeadChat = (scope: ClientScope, { waId, customerId }: Person) =>
  whatsappChatRepository.findClientChat(scope.organizationId, waId, customerId);

/**
 * The chat with a lead that this person may see. It is theirs too while nobody has it; someone
 * else's stays closed.
 */
export async function assertLeadChatOpen(scope: ClientScope, person: Person): Promise<void> {
  if (!isRestricted(scope, person.customerId)) return;
  const chat = await findLeadChat(scope, person);
  if (chat?.assigneeId && chat.assigneeId !== scope.viewer?.userId) throw notYours();
}

/** Whoever sees only their own gets the chat they start, or it would be out of their sight. */
export async function keepStartedChat(
  scope: ClientScope,
  customerId: string | null,
  chatId: string
): Promise<void> {
  if (!scope.viewer || !isRestricted(scope, customerId)) return;
  await whatsappChatRepository.takeUnassigned(chatId, scope.viewer.userId);
}

/** The same after a message to a lead. */
export async function keepLeadChat(scope: ClientScope, person: Person): Promise<void> {
  if (!isRestricted(scope, person.customerId)) return;
  const chat = await findLeadChat(scope, person);
  if (chat) await keepStartedChat(scope, person.customerId, chat.id);
}
