import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import type { ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { isRestricted, mayOpenOwn } from '@/shared/server/own-scope';
import { findTwinOwners } from '../assign/assign-subject';
import { toWaId } from './wa-id';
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
 * someone else's customer by typing the number.
 */
export async function assertMayWrite(
  scope: ClientScope,
  { customerId, waId: typed }: Person
): Promise<void> {
  if (!isRestricted(scope, customerId)) return;
  const { organizationId, viewer } = scope;
  // Meta also takes a number without its country code, and finds the same person.
  for (const waId of new Set([typed, toWaId(typed) ?? typed])) {
    const chat = await whatsappChatRepository.findClientChat(organizationId, waId, customerId);
    if (chat) {
      if (!mayOpenOwn(scope, { customerId, assigneeId: chat.assigneeId })) throw notYours();
      continue;
    }
    const owners = await findTwinOwners(prisma, { organizationId, customerId, waId });
    if (owners.length > 0 && !owners.includes(viewer!.userId)) throw notYours();
  }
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
  messageId: string
): Promise<void> {
  if (!scope.viewer || !isRestricted(scope, customerId)) return;
  await whatsappChatRepository.takeStarted(messageId, scope.viewer.userId);
}

/** The same after a message to a lead of theirs, also when the chat was there already. */
export async function keepLeadChat(scope: ClientScope, person: Person): Promise<void> {
  if (!scope.viewer || !isRestricted(scope, person.customerId)) return;
  const chat = await findLeadChat(scope, person);
  if (chat) await whatsappChatRepository.takeUnassigned(chat.id, scope.viewer.userId);
}
