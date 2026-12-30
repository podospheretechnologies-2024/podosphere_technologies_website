import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Every way to a chat or lead by its id, or in a list, asks the database only for the person's own.
 * The database here is empty and writes down what it is asked.
 */
const asked = vi.hoisted(() => [] as { table: string; action: string; where: unknown }[]);
vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ META_GRAPH_VERSION: 'v26.0' }) }));
vi.mock('@/shared/lib/prisma', () => {
  const empty: Record<string, unknown> = { findFirst: null, findUnique: null, count: 0 };
  const table = (name: string) =>
    new Proxy(
      {},
      {
        get: (_target, action: string) => async (args?: { where?: unknown }) => {
          asked.push({ table: name, action, where: args?.where });
          return action in empty ? empty[action] : [];
        },
      }
    );
  return { prisma: new Proxy({}, { get: (_target, name: string) => table(name) }) };
});
vi.mock('../ai/claude.client', () => ({ askClaude: vi.fn(), isClaudeConfigured: () => true }));

import type { ClientScope } from '@/shared/server/client-scope';
import { findChatAdSource } from '../meta-events/ad-source.service';
import { leadWhatsAppService } from '../whatsapp/lead-whatsapp.service';
import { whatsappService } from '../whatsapp/whatsapp.service';
import { updateInboxThreads } from './inbox-bulk.service';
import { inboxReport } from './inbox-report.service';
import { inboxService } from './inbox.service';

const everyone: ClientScope = { organizationId: 'org', customerIds: ['a'] };
const limited: ClientScope = {
  ...everyone,
  viewer: { userId: 'me', restricted: [{ customerId: 'a', seeUnassigned: false }] },
};
const author = { id: 'me', name: 'Me' };
const upload = { name: 'a.png', type: 'image/png', bytes: Buffer.from('x') } as never;

const ways: Record<string, (scope: ClientScope) => Promise<unknown>> = {
  'chat list': (scope) => inboxService.listThreads(scope, { view: 'open', search: 'x' }),
  'one chat': (scope) => inboxService.getThread(scope, 'x'),
  'change a chat': (scope) => inboxService.updateThread(scope, 'x', { assigneeId: 'me' }),
  'note on a chat': (scope) => inboxService.addNote(scope, 'x', 'text', author),
  'chat counts and labels': (scope) => inboxService.summary(scope, 'me'),
  'file in a chat': (scope) => inboxService.uploadFile(scope, 'x', upload),
  'reply to a chat': (scope) => inboxService.reply(scope, 'x', 'text'),
  'hide a comment': (scope) => inboxService.hide(scope, 'x'),
  'delete a comment': (scope) => inboxService.remove(scope, 'x'),
  'AI reads a chat': (scope) => inboxService.triage(scope, 'x'),
  'ad behind a chat': (scope) => findChatAdSource(scope, 'x'),
  'many chats at once': (scope) => updateInboxThreads(scope, { ids: ['x'], action: 'close' }),
  'chat report': (scope) => inboxReport(scope, 7),
  'lead list': (scope) => inboxService.listLeads(scope, { search: 'x' }),
  'give leads': (scope) => inboxService.assignLeads(scope, ['x'], 'me'),
  'stage of a lead': (scope) => inboxService.updateLeadStage(scope, 'x', 'won'),
  'score a lead': (scope) => inboxService.scoreLead(scope, 'x'),
  'lead to the CRM': (scope) => inboxService.pushLeadToCrm(scope, 'x'),
  'chat of a lead': (scope) => leadWhatsAppService.chat(scope, 'x'),
  'template to leads': (scope) =>
    leadWhatsAppService.sendTemplate(scope, { leadIds: ['x'], templateName: 't', language: 'en' }),
  'WhatsApp list': (scope) => whatsappService.listConversations(scope),
  'one WhatsApp chat': (scope) => whatsappService.getConversation(scope, 'x'),
  'give a WhatsApp chat': (scope) => whatsappService.assign(scope, 'x', 'me'),
  'reply in a WhatsApp chat': (scope) => whatsappService.replyFrom(scope, 'x'),
};

const TABLES = /^(socialInbox|socialLead$|whatsApp(Conversation|Message))/;
const questions = () => asked.filter(({ table }) => TABLES.test(table));
const OWN = '{"customerId":{"notIn":["a"]}},{"assigneeId":"me"}';

beforeEach(() => {
  asked.length = 0;
});

describe.each(Object.entries(ways))('%s', (_name, way) => {
  it('is only the person’s own with the switch', async () => {
    await way(limited).catch(() => undefined);
    expect(questions().length).toBeGreaterThan(0);
    for (const { table, action, where } of questions()) {
      expect(JSON.stringify(where), `${table}.${action}`).toContain(OWN);
    }
  });

  it('is the whole client without it', async () => {
    await way(everyone).catch(() => undefined);
    expect(questions().length).toBeGreaterThan(0);
    expect(JSON.stringify(questions())).not.toContain('notIn');
  });
});
