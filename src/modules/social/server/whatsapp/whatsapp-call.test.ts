import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

vi.mock('server-only', () => ({}));
const SECRET = 'app-secret';
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ META_APP_SECRET: SECRET, META_GRAPH_VERSION: 'v26.0' }),
}));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: () => 'token' }));
vi.mock('@/shared/lib/prisma', async () => ({
  prisma: (await import('./whatsapp-call.fixture')).prismaFake,
}));
const here = vi.hoisted(() => ({ isHere: true }));
vi.mock('./whatsapp-call.presence', () => ({
  isHere: async () => here.isHere,
  markHere: vi.fn(),
}));
vi.mock('./whatsapp-call.held', async () => (await import('./whatsapp-call.fixture')).heldFake);
vi.mock('./whatsapp-call.graph', async (original) => ({
  ...(await original<typeof import('./whatsapp-call.graph')>()),
  callAction: (await import('./whatsapp-call.fixture')).fakeCallAction,
}));
const assignNew = vi.fn();
vi.mock('../assign/assign-engine', () => ({
  assignNew: (...args: unknown[]) => assignNew(...args),
}));
const alertAboutChat = vi.fn();
vi.mock('../notifications/chat-alert', () => ({
  alertAboutChat: (...args: unknown[]) => alertAboutChat(...args),
}));
const maybeReply = vi.fn();
vi.mock('./auto-reply.service', () => ({
  autoReplyService: { maybeReply: (...args: unknown[]) => maybeReply(...args) },
}));

vi.mock('./whatsapp-chat.repository', async () => ({
  whatsappChatRepository: (await import('./whatsapp-call.fixture')).repositoryFake,
}));

const access = vi.hoisted(() => ({
  person: 'mia',
  clients: ['client-a'] as string[],
  can: ['inbox'] as string[],
  ownOnly: undefined as { seeUnassigned: boolean } | undefined,
}));
vi.mock('@/shared/server/access', () => ({
  getAccess: async () => {
    const admin = access.person === 'admin';
    return {
      user: { id: access.person },
      organization: { id: 'org-1' },
      role: admin ? 'ADMIN' : 'MEMBER',
      clientIds: admin ? 'all' : access.clients,
      ownOnly: new Map(access.ownOnly ? [['client-a', access.ownOnly]] : []),
      can: (right: string, client: string | null) =>
        admin || (client !== null && access.clients.includes(client) && access.can.includes(right)),
    };
  },
}));

import { POST as webhook } from '@/app/api/webhooks/whatsapp/route';
import { GraphApiError } from '../integrations/providers/meta/graph-client';
import { CLIENT, NUMBER, ORG, db, meta, resetCalls, statusOf } from './whatsapp-call.fixture';
import { sweepCalls } from './whatsapp-call.jobs';
import { whatsappCallService as service } from './whatsapp-call.service';
import { callState } from './whatsapp-call.state';
import { ringTargets } from './whatsapp-call.targets';

const CALLER = '10000000001';
const OFFER = 'v=0 offer';
const seconds = (offset = 0) => String(Math.floor(Date.now() / 1000) + offset);

interface EventOptions {
  id?: string;
  number?: string;
  extra?: Record<string, unknown>;
  field?: string;
}

async function send(value: Record<string, unknown>, field = 'calls') {
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: 'waba', changes: [{ field, value }] }],
  });
  const signature = `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`;
  const response = await webhook(
    new Request('http://localhost/api/webhooks/whatsapp', {
      method: 'POST',
      body,
      headers: { 'x-hub-signature-256': signature },
    }) as NextRequest
  );
  expect(response.status).toBe(200);
}

const event = (
  name: 'connect' | 'terminate',
  { id = 'wacid.1', number = NUMBER, extra = {} }: EventOptions = {}
) =>
  send({
    metadata: { phone_number_id: number },
    contacts: [{ wa_id: CALLER, profile: { name: 'Cora' } }],
    calls: [
      {
        id,
        from: CALLER,
        to: '1',
        event: name,
        direction: 'USER_INITIATED',
        timestamp: seconds(),
        ...(name === 'connect' ? { session: { sdp_type: 'offer', sdp: OFFER } } : {}),
        ...extra,
      },
    ],
  });
const answeredFor = (duration: number, status: unknown = 'COMPLETED') => ({
  extra: { start_time: seconds(-duration), end_time: seconds(), duration, status },
});

const as = (person: string) => {
  access.person = person;
};
const callId = () => String(db.calls[0].id);
const rings = () => service.ringing();

beforeEach(() => {
  resetCalls();
  vi.clearAllMocks();
  here.isHere = true;
  assignNew.mockResolvedValue({ result: 'kept' });
  Object.assign(access, { person: 'mia', clients: [CLIENT], can: ['inbox'], ownOnly: undefined });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('a customer calls', () => {
  it('rings, is answered, and ends, all the way', async () => {
    await event('connect');
    expect(await rings()).toMatchObject([{ name: 'Cora', clientName: 'Client client-a' }]);
    // How Meta connects is not for everyone whose screen rings.
    expect(JSON.stringify(await rings())).not.toContain(OFFER);

    expect(await service.claim(callId())).toEqual({ id: callId(), offer: OFFER });
    expect(await rings()).toEqual([]);
    expect(await service.answer(callId(), 'v=0 answer')).toEqual({ status: 'answered' });
    expect(await service.beat(callId())).toEqual({ status: 'answered', answer: null });

    await event('terminate', answeredFor(42));
    expect(await service.beat(callId())).toEqual({ status: 'ended', answer: null });
    expect(db.calls[0]).toMatchObject({
      status: 'ended',
      durationSec: 42,
      answeredById: 'mia',
      remoteSdp: null,
    });
    expect(meta.asked).toEqual([{ action: 'accept', call_id: 'wacid.1', sdp: 'v=0 answer' }]);
    expect(alertAboutChat).not.toHaveBeenCalled();
  });

  it('is no message, so no automatic answer, but opens the 24-hour window', async () => {
    await event('connect');
    expect(db.chats).toMatchObject([{ lastInboundAt: null, lastPreview: 'Incoming call' }]);
    expect(db.chats[0].lastCallAt).toBeInstanceOf(Date);
    expect(maybeReply).not.toHaveBeenCalled();
  });

  it('that nobody takes is missed: unread, and the person of the chat hears of it', async () => {
    await event('connect');
    db.chats[0].assigneeId = 'mia';
    await event('terminate');
    expect(statusOf('wacid.1')).toBe('missed');
    expect(db.chats[0]).toMatchObject({ lastPreview: 'Missed call', unreadCount: 1 });
    expect(alertAboutChat).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        type: 'missed_call',
        customerId: CLIENT,
        content: 'Missed WhatsApp call from Cora.',
        link: `/dashboard/social/whatsapp?chat=${db.chats[0].id}`,
      }),
      { assigneeId: 'mia' }
    );
  });

  it('gets the events twice and in the wrong order without a second ring or alert', async () => {
    await event('connect');
    await event('connect');
    expect(db.calls).toHaveLength(1);
    await event('terminate');
    await event('terminate');
    expect(alertAboutChat).toHaveBeenCalledTimes(1);

    await event('terminate', { id: 'wacid.2' });
    await event('connect', { id: 'wacid.2' });
    expect(statusOf('wacid.2')).toBe('missed');
    expect(await rings()).toEqual([]);
    expect(alertAboutChat).toHaveBeenCalledTimes(2);
  });

  it('answered somewhere else, or with a status as a list, is not missed', async () => {
    await event('connect');
    await event('terminate', answeredFor(5, ['COMPLETED']));
    expect(db.calls[0]).toMatchObject({ status: 'ended', durationSec: 5, answeredById: null });
    expect(alertAboutChat).not.toHaveBeenCalled();
  });

  it('long ago does not ring', async () => {
    await event('connect', { extra: { timestamp: seconds(-600) } });
    expect(db.calls).toEqual([]);
  });

  it('is known by the id of Meta when their number is hidden', async () => {
    await event('connect', { extra: { from: undefined, from_user_id: 'US.1' } });
    expect(db.chats[0].waId).toBe('US.1');
  });

  it('gives a new chat to someone by the rules before it rings', async () => {
    assignNew.mockImplementation(async () => {
      db.chats[0].assigneeId = 'noah';
    });
    await event('connect');
    expect(await rings()).toEqual([]);
    as('noah');
    expect(await rings()).toHaveLength(1);
  });

  it('does not wait long for those rules', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    assignNew.mockReturnValue(new Promise(() => undefined));
    const done = event('connect');
    await vi.advanceTimersByTimeAsync(1_100);
    await done;
    vi.useRealTimers();
    expect(statusOf('wacid.1')).toBe('ringing');
  });
});

describe('calls that are not for here', () => {
  it('switched off: nothing is stored, only that Meta sends call events', async () => {
    db.numbers[0].callsEnabled = false;
    await event('connect');
    await event('terminate');
    expect(db.calls).toEqual([]);
    expect(db.chats).toEqual([]);
    expect(db.numbers[0].callsWebhookAt).toBeInstanceOf(Date);
  });

  it('switched off during a call: that call still ends', async () => {
    await event('connect');
    await service.claim(callId());
    await service.answer(callId(), 'v=0');
    db.numbers[0].callsEnabled = false;
    await event('terminate', answeredFor(9));
    expect(statusOf('wacid.1')).toBe('ended');
  });

  it('a number linked with PodoCRM, or an unknown one', async () => {
    await event('connect', { number: 'someone-else' });
    db.crmLinks.push({ phoneNumberId: NUMBER, organizationId: ORG });
    await event('connect');
    expect(db.calls).toEqual([]);
    expect(db.numbers[0].callsWebhookAt).toBeNull();
  });

  it('a mistake in a call never makes Meta send the messages again', async () => {
    assignNew.mockRejectedValue(new Error('database away'));
    await event('connect');
    expect(db.calls).toEqual([]);
  });
});

describe('whose screen rings', () => {
  const now = new Date('2026-01-01T10:00:00Z');
  const targets = async (assigneeId: string | null, customerId: string | null = CLIENT) =>
    Object.fromEntries(
      (await ringTargets({ organizationId: ORG, customerId, assigneeId }, now)).map(
        ({ userId, ringAt }) => [userId, (ringAt.getTime() - now.getTime()) / 1000]
      )
    );

  it('the person of the chat first, owners and admins 15 seconds later', async () => {
    expect(await targets('mia')).toEqual({ mia: 0, admin: 15 });
    expect(await targets('admin')).toEqual({ admin: 0 });
  });

  it('admins at once when that person has no page open', async () => {
    here.isHere = false;
    expect(await targets('mia')).toEqual({ mia: 0, admin: 0 });
  });

  it('a chat nobody has: everyone with the inbox', async () => {
    expect(await targets(null)).toEqual({ admin: 0, mia: 0, noah: 0 });
  });

  it('with own chats only: owners and admins, and members where they see such chats', async () => {
    db.assignSettings.push({ customerId: CLIENT, ownOnly: true, membersSeeUnassigned: false });
    expect(await targets(null)).toEqual({ admin: 0 });
    db.assignSettings[0].membersSeeUnassigned = true;
    expect(await targets(null)).toEqual({ admin: 0, mia: 0, noah: 0 });
  });

  it('whoever lost the inbox does not count, and a number without a client is for admins', async () => {
    expect(await targets('writer')).toEqual({ admin: 0, mia: 0, noah: 0 });
    db.users.find(({ id }) => id === 'mia')!.clientMemberships = [];
    db.users.find(({ id }) => id === 'noah')!.clientMemberships = [];
    expect(await targets(null, null)).toEqual({ admin: 0 });
  });
});

describe('answering', () => {
  beforeEach(() => event('connect'));

  it('only one of two gets it, and the other hears who has it', async () => {
    const first = service.claim(callId());
    as('noah');
    const results = await Promise.allSettled([first, service.claim(callId())]);
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    const lost = results.find(({ status }) => status === 'rejected') as PromiseRejectedResult;
    expect(lost.reason).toMatchObject({ status: 409 });
    expect(lost.reason.message).toMatch(/took this call|another tab/);
  });

  it('in a second tab, or too late', async () => {
    await service.claim(callId());
    await expect(service.claim(callId())).rejects.toThrow('You answered it in another tab.');
    await event('terminate');
    await expect(service.claim(callId())).rejects.toThrow('The caller hung up.');
    await expect(service.answer(callId(), 'v=0')).rejects.toThrow('The caller hung up.');
    expect(meta.asked).toEqual([]);
    expect(db.calls[0].answeredById).toBeNull();
  });

  it('without a microphone it rings on', async () => {
    await service.claim(callId());
    await service.release(callId());
    expect(await rings()).toHaveLength(1);
    // Somebody else's release does nothing.
    await service.claim(callId());
    as('noah');
    await service.release(callId());
    expect(statusOf('wacid.1')).toBe('connecting');
  });

  it('Meta says no: it rings on, with the reason', async () => {
    meta.answer.mockRejectedValueOnce(new GraphApiError('bad', 400, 138038));
    await service.claim(callId());
    await expect(service.answer(callId(), 'v=0')).rejects.toThrow('Another app is set');
    expect(statusOf('wacid.1')).toBe('ringing');
  });

  it('no clear answer from Meta: the call is ended, so nobody listens to silence', async () => {
    meta.answer.mockRejectedValueOnce(new Error('timeout'));
    await service.claim(callId());
    await expect(service.answer(callId(), 'v=0')).rejects.toThrow('Meta did not answer');
    expect(statusOf('wacid.1')).toBe('failed');
    expect(meta.asked.map(({ action }) => action)).toEqual(['accept', 'terminate']);
  });

  it('the caller hangs up while Meta connects', async () => {
    await service.claim(callId());
    meta.answer.mockImplementationOnce(() => event('terminate'));
    await expect(service.answer(callId(), 'v=0')).rejects.toThrow('The caller hung up.');
    expect(statusOf('wacid.1')).toBe('missed');
  });
});

describe('declining', () => {
  beforeEach(() => event('connect'));

  it('is for one screen, and turns the caller away when nobody is left', async () => {
    await service.decline(callId(), false);
    expect(await rings()).toEqual([]);
    expect(statusOf('wacid.1')).toBe('ringing');
    as('noah');
    await service.decline(callId(), false);
    as('admin');
    await service.decline(callId(), false);
    expect(statusOf('wacid.1')).toBe('declined');
    expect(meta.asked).toEqual([{ action: 'reject', call_id: 'wacid.1' }]);
    await event('terminate');
    expect(alertAboutChat).not.toHaveBeenCalled();
  });

  it('for the whole team', async () => {
    await service.decline(callId(), true);
    expect(statusOf('wacid.1')).toBe('declined');
  });

  it('by the person of the chat lets the admins hear it at once', async () => {
    db.rings.length = 0;
    db.rings.push(
      { callId: callId(), userId: 'mia', state: 'ringing', ringAt: new Date() },
      { callId: callId(), userId: 'admin', state: 'ringing', ringAt: new Date(Date.now() + 9_000) }
    );
    as('admin');
    expect(await rings()).toEqual([]);
    as('mia');
    await service.decline(callId(), false);
    as('admin');
    expect(await rings()).toHaveLength(1);
  });
});

describe('ending', () => {
  beforeEach(async () => {
    await event('connect');
    await service.claim(callId());
  });

  it('tells Meta, and keeps the length that Meta counted', async () => {
    await service.answer(callId(), 'v=0');
    await service.end(callId());
    expect(statusOf('wacid.1')).toBe('ended');
    await service.end(callId());
    expect(meta.asked.map(({ action }) => action)).toEqual(['accept', 'terminate']);
    await event('terminate', answeredFor(31));
    expect(db.calls[0]).toMatchObject({ status: 'ended', durationSec: 31 });
  });

  it('a page that closes before the call connected lets it ring on', async () => {
    await service.end(callId());
    expect(statusOf('wacid.1')).toBe('ringing');
  });

  it('a page that closes while Meta connects ends the call, for it may have connected', async () => {
    meta.answer.mockImplementationOnce(() => service.end(callId()));
    await expect(service.answer(callId(), 'v=0')).rejects.toMatchObject({ status: 409 });
    expect(statusOf('wacid.1')).toBe('failed');
    expect(meta.asked[1]).toEqual({ action: 'terminate', call_id: 'wacid.1' });
    expect(await rings()).toEqual([]);
  });

  it('is only for whoever is in the call, also when the chat went to someone else', async () => {
    await service.answer(callId(), 'v=0');
    db.chats[0].assigneeId = 'noah';
    access.ownOnly = { seeUnassigned: false };
    for (const other of ['noah', 'admin']) {
      as(other);
      await expect(service.end(callId())).rejects.toMatchObject({ status: 404 });
      await expect(service.beat(callId())).rejects.toMatchObject({ status: 404 });
    }
    as('mia');
    await service.end(callId());
    expect(statusOf('wacid.1')).toBe('ended');
  });
});

describe('who may open a call', () => {
  beforeEach(() => event('connect'));
  const refused = async () => {
    await expect(service.claim(callId())).rejects.toMatchObject({ status: 404 });
    expect(statusOf('wacid.1')).toBe('ringing');
  };

  it('not without the inbox, nor from another client', async () => {
    access.can = ['draft'];
    await refused();
    access.can = ['inbox'];
    access.clients = ['client-b'];
    await refused();
  });

  it('not someone else’s chat with own chats only', async () => {
    access.ownOnly = { seeUnassigned: false };
    await refused();
    db.chats[0].assigneeId = 'noah';
    await refused();
    db.chats[0].assigneeId = 'mia';
    await expect(service.claim(callId())).resolves.toMatchObject({ offer: OFFER });
  });

  it('not when it does not ring for them', async () => {
    db.rings.splice(0, db.rings.length, ...db.rings.filter(({ userId }) => userId !== 'mia'));
    await refused();
  });
});

describe('what a closed browser or a lost event leaves', () => {
  beforeEach(() => event('connect'));
  const later = (ms: number) => new Date(Date.now() + ms);

  it('an answer that got stuck rings again, and a call that rings on is missed', async () => {
    await service.claim(callId());
    expect(await sweepCalls(later(10_000))).toEqual({ released: 0, missed: 0, ended: 0 });
    expect(await sweepCalls(later(20_000))).toEqual({ released: 1, missed: 0, ended: 0 });
    expect(await sweepCalls(later(100_000))).toEqual({ released: 0, missed: 1, ended: 0 });
    expect(alertAboutChat).toHaveBeenCalledTimes(1);
  });

  it('a call without a word from the browser is ended at Meta too', async () => {
    await service.claim(callId());
    await service.answer(callId(), 'v=0');
    expect(await sweepCalls(later(30_000))).toMatchObject({ ended: 0 });
    expect(await sweepCalls(later(50_000))).toMatchObject({ ended: 1 });
    expect(statusOf('wacid.1')).toBe('ended');
    expect(meta.asked.at(-1)).toEqual({ action: 'terminate', call_id: 'wacid.1' });
  });

  it('a call whose browser is back while others are ended goes on', async () => {
    await event('connect', { id: 'wacid.2' });
    for (const { id } of db.calls) {
      await service.claim(String(id));
      await service.answer(String(id), 'v=0');
    }
    const at = later(50_000);
    meta.answer.mockImplementationOnce(async () => {
      db.calls[1].heartbeatAt = at;
    });
    expect(await sweepCalls(at)).toMatchObject({ ended: 1 });
    expect(db.calls.map(({ status }) => status)).toEqual(['ended', 'answered']);
  });

  it('a call that we stopped connecting halfway is ended, and does not ring again', async () => {
    await service.claim(callId());
    db.calls[0].acceptSentAt = new Date();
    expect(await sweepCalls(later(20_000))).toEqual({ released: 0, missed: 0, ended: 0 });
    expect(await sweepCalls(later(40_000))).toEqual({ released: 0, missed: 0, ended: 1 });
    expect(statusOf('wacid.1')).toBe('failed');
    expect(meta.asked).toEqual([{ action: 'terminate', call_id: 'wacid.1' }]);
  });
});

it('the log never holds Meta’s id of a call, which has the phone number in it', async () => {
  assignNew.mockRejectedValue(new Error('broken'));
  await event('connect', { id: 'wacid.secret' });
  await event('terminate', { id: 'wacid.secret', extra: { direction: 'BUSINESS_INITIATED' } });
  const lines = [console.error, console.warn].flatMap((log) => vi.mocked(log).mock.calls);
  expect(lines.length).toBeGreaterThan(1);
  expect(JSON.stringify(lines)).not.toContain('wacid.secret');
});

it('a call that is over stays as it is', async () => {
  await event('connect');
  await event('terminate');
  const id = callId();
  const before = { ...db.calls[0] };
  expect(await callState.claim(id, 'mia')).toBe(false);
  expect(await callState.asking(id, 'mia')).toBe(false);
  const asked = { recordingAsked: false, transcriptAsked: false, error: null };
  expect(await callState.answered(id, 'mia', asked)).toBe(false);
  expect(await callState.picked(id, new Date())).toBe(false);
  expect(await callState.giveUp(id, 'missed')).toBe(false);
  expect(await callState.release(id, 'mia')).toBe(false);
  expect(await callState.refused(id, 'mia')).toBe(false);
  expect(await callState.decline(id)).toBe(false);
  expect(await callState.fail(id, 'mia', 'x')).toBe(false);
  expect(await callState.hangUp({ id, answeredAt: null })).toBe(false);
  expect(
    await callState.finish({ id, answeredAt: null }, { at: new Date(), durationSec: null })
  ).toBe(null);
  expect(db.calls[0]).toEqual(before);
});
