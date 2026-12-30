import { createHash, createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

/*
 * Whole calls from start to end: Meta's side comes in through the signed webhook, the browser's side
 * through the routes' service, and the files through the job. Only Meta, the AI and the disk are fake.
 */

vi.mock('server-only', () => ({}));
const SECRET = 'app-secret';
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ META_APP_SECRET: SECRET, META_GRAPH_VERSION: 'v26.0' }),
}));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: () => 'token' }));
vi.mock('@/shared/lib/prisma', async () => ({
  prisma: (await import('./whatsapp-call.fixture')).prismaFake,
}));
vi.mock('./whatsapp-call.presence', () => ({ isHere: async () => true, markHere: vi.fn() }));
vi.mock('./whatsapp-call.held', async () => (await import('./whatsapp-call.fixture')).heldFake);
const callMedia = vi.fn();
vi.mock('./whatsapp-call.graph', async (original) => {
  const fake = await import('./whatsapp-call.fixture');
  return {
    ...(await original<typeof import('./whatsapp-call.graph')>()),
    callAction: fake.fakeCallAction,
    startCall: fake.fakeStartCall,
    callPermission: fake.fakeCallPermission,
    callMedia: (...args: unknown[]) => callMedia(...args),
  };
});
vi.mock('../assign/assign-engine', () => ({ assignNew: async () => ({ result: 'kept' }) }));
const alertAboutChat = vi.fn();
vi.mock('../notifications/chat-alert', () => ({
  alertAboutChat: (...args: unknown[]) => alertAboutChat(...args),
}));
vi.mock('../podocrm/crm-chat-link', () => ({ crmChatLink: async () => null }));
vi.mock('./whatsapp-chat.repository', async () => ({
  whatsappChatRepository: (await import('./whatsapp-call.fixture')).repositoryFake,
}));

const disk = vi.hoisted(() => ({ files: new Map<string, Buffer>() }));
vi.mock('../storage/storage.factory', () => ({
  getStorage: () => ({
    async savePrivate(body: ReadableStream<Uint8Array>, { extension }: { extension: string }) {
      const key = `file-${disk.files.size + 1}.${extension}`;
      disk.files.set(key, Buffer.from(await new Response(body).arrayBuffer()));
      return { key };
    },
    removePrivate: async (key: string) => void disk.files.delete(key),
  }),
}));
const askAI = vi.fn();
vi.mock('../ai/claude.client', () => ({ askAI: (...args: unknown[]) => askAI(...args) }));

const access = vi.hoisted(() => ({ person: 'mia', ownOnly: false, can: ['inbox'] }));
vi.mock('@/shared/server/access', () => ({
  getAccess: async () => ({
    user: { id: access.person, name: 'Mia' },
    organization: { id: 'org-1' },
    role: 'MEMBER',
    clientIds: ['client-a'],
    ownOnly: new Map(access.ownOnly ? [['client-a', { seeUnassigned: false }]] : []),
    can: (right: string, client: string | null) =>
      client === 'client-a' && access.can.includes(right),
  }),
}));

import { POST as webhook } from '@/app/api/webhooks/whatsapp/route';
import { HttpError } from '@/shared/server/http-error';
import { GraphApiError } from '../integrations/providers/meta/graph-client';
import { fetchCallFiles } from './whatsapp-call.fetch';
import {
  CLIENT,
  NUMBER,
  ORG,
  db,
  held,
  meta,
  repositoryFake,
  resetCalls,
} from './whatsapp-call.fixture';
import { cleanUpCallFiles, sweepCalls } from './whatsapp-call.jobs';
import { whatsappCallSettingsService as settings } from './whatsapp-call-settings.service';
import { whatsappCallService as service } from './whatsapp-call.service';

const PERSON = '10000000001';
const CHAT = 'chat-a';
const OWNER = { organizationId: ORG, customerId: CLIENT };
const HOUR = 60 * 60 * 1000;
const seconds = (offset = 0) => String(Math.floor(Date.now() / 1000) + offset);
const later = (ms: number) => new Date(Date.now() + ms);

async function send(value: Record<string, unknown>) {
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba',
        changes: [{ field: 'calls', value: { metadata: { phone_number_id: NUMBER }, ...value } }],
      },
    ],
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

const event = (name: string, extra: Record<string, unknown> = {}) =>
  send({
    contacts: [{ wa_id: PERSON, profile: { name: 'Cora' } }],
    calls: [
      {
        id: 'wacid.in',
        from: PERSON,
        event: name,
        direction: 'USER_INITIATED',
        timestamp: seconds(),
        ...extra,
      },
    ],
  });
const talked = (duration: number) => ({
  start_time: seconds(-duration),
  end_time: seconds(),
  duration,
  status: 'COMPLETED',
});

/** An event of the call that we started. */
const ours = (name: string, extra: Record<string, unknown> = {}) =>
  event(name, {
    id: 'wacid.ours',
    from: undefined,
    direction: 'BUSINESS_INITIATED',
    ...extra,
  });
/** `ref`: with our own id. Meta gives it back here and at the end, but not in `connect`. */
const status = (what: string, ref = false) =>
  send({
    statuses: [
      {
        id: 'wacid.ours',
        type: 'call',
        status: what,
        timestamp: seconds(),
        ...(ref ? { biz_opaque_callback_data: call().id } : {}),
      },
    ],
  });
const picksUp = { session: { sdp_type: 'answer', sdp: 'v=0 theirs' } };

const call = () => db.calls[0];
const id = () => String(call().id);

/** Files that Meta has, by the id it gives them. */
const files = new Map<string, { body: Buffer; type: string; sha256?: string }>();
const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
  if (init?.method === 'POST') return Response.json({ messages: [{ id: 'wamid.ask' }] });
  const file = files.get(String(input).split('/').at(-1)!);
  return file
    ? new Response(new Uint8Array(file.body), { headers: { 'content-type': file.type } })
    : new Response(null, { status: 404 });
});

beforeEach(() => {
  vi.clearAllMocks();
  resetCalls();
  disk.files.clear();
  files.clear();
  Object.assign(access, { person: 'mia', ownOnly: false, can: ['inbox'] });
  vi.stubGlobal('fetch', fetchMock);
  callMedia.mockImplementation(async (_number: unknown, mediaId: string) => ({
    url: `https://lookaside.fbsbx.com/${mediaId}`,
    mimeType: files.get(mediaId)?.type ?? null,
    sha256: files.get(mediaId)?.sha256 ?? null,
  }));
  askAI.mockResolvedValue({ summary: ' Wants a red one. ', nextSteps: ['Send the price', ''] });
  for (const level of ['error', 'warn'] as const) {
    vi.spyOn(console, level).mockImplementation(() => undefined);
  }
});

describe('a call from a customer that is kept', () => {
  const sound = Buffer.from('sound of the call');
  const words = Buffer.from(
    JSON.stringify({
      transcript: {
        language: 'en',
        segments: [
          { channel: 0, text: 'Hello.' },
          { channel: 1, text: 'I want' },
          { channel: 1, text: 'a red one.' },
        ],
      },
    })
  );

  beforeEach(() => {
    Object.assign(db.numbers[0], {
      callsRecord: true,
      callsTranscribe: true,
      callsSummarize: true,
    });
    files.set('media-sound', {
      body: sound,
      type: 'audio/ogg; codecs=opus',
      sha256: createHash('sha256').update(sound).digest('hex'),
    });
    files.set('media-words', { body: words, type: 'application/json' });
  });

  const talk = async () => {
    await event('connect', { session: { sdp_type: 'offer', sdp: 'v=0 offer' } });
    await service.claim(id());
    await service.answer(id(), 'v=0 answer');
    await event('terminate', talked(42));
  };
  const soundReady = () =>
    event('call_recording_available', { call_recording: { audio: { id: 'media-sound' } } });
  const wordsReady = () =>
    event('call_transcription_available', { call_transcript: { document: { id: 'media-words' } } });

  it('has its recording, its text and its summary in the end', async () => {
    await talk();
    expect(meta.asked[0]).toMatchObject({
      action: 'accept',
      keeps: ['recording', 'transcription'],
    });
    await expect(service.recording(id())).rejects.toMatchObject({ status: 404 });

    await soundReady();
    await wordsReady();
    expect(await fetchCallFiles(later(1_000))).toEqual({ done: 1, again: 0 });

    const { key, mimeType } = await service.recording(id());
    expect(mimeType).toBe('audio/ogg');
    expect(key).toMatch(/\.ogg$/);
    expect(disk.files.get(key)).toEqual(sound);
    expect(await service.transcript(id())).toEqual({
      text: 'Team: Hello.\nCustomer: I want a red one.',
      language: 'en',
    });
    expect(call()).toMatchObject({
      status: 'ended',
      durationSec: 42,
      summaryState: 'stored',
      summary: { summary: 'Wants a red one.', nextSteps: ['Send the price'] },
      nextFetchAt: null,
    });
    // Paid by the client of the call, whoever's screen is open.
    expect(askAI).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        feature: 'call-summary',
        scope: { organizationId: ORG, customerIds: [CLIENT] },
      })
    );
    // The token goes to Meta only.
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      'https://lookaside.fbsbx.com/media-sound',
      'https://lookaside.fbsbx.com/media-words',
    ]);

    // Again the same events: nothing is fetched twice.
    await soundReady();
    await wordsReady();
    expect(await fetchCallFiles(later(1_000))).toEqual({ done: 0, again: 0 });
  });

  it('is there for whoever may see the chat, and nobody else', async () => {
    await talk();
    await soundReady();
    await fetchCallFiles(later(1_000));
    db.chats[0].assigneeId = 'noah';
    access.ownOnly = true;
    await expect(service.recording(id())).rejects.toMatchObject({ status: 404 });
    await expect(service.transcript(id())).rejects.toMatchObject({ status: 404 });
    await expect(service.deleteFiles(id())).rejects.toMatchObject({ status: 404 });
    access.person = 'noah';
    await expect(service.recording(id())).resolves.toMatchObject({ mimeType: 'audio/ogg' });
    access.can = ['draft'];
    await expect(service.recording(id())).rejects.toMatchObject({ status: 404 });
  });

  it('keeps nothing that was not asked for', async () => {
    Object.assign(db.numbers[0], { callsRecord: false, callsTranscribe: false });
    await talk();
    expect(meta.asked[0]).not.toHaveProperty('keeps');
    await soundReady();
    await wordsReady();
    expect(await fetchCallFiles(later(1_000))).toEqual({ done: 0, again: 0 });
    expect(call()).toMatchObject({ recordingState: null, transcriptState: null });
  });

  it('is answered without a recording when Meta refuses the recording', async () => {
    meta.answer.mockRejectedValueOnce(new GraphApiError('purpose too long', 400, 100));
    await event('connect', { session: { sdp_type: 'offer', sdp: 'v=0 offer' } });
    await service.claim(id());
    expect(await service.answer(id(), 'v=0')).toEqual({ status: 'answered' });
    expect(meta.asked).toHaveLength(2);
    expect(meta.asked[1]).not.toHaveProperty('keeps');
    expect(call()).toMatchObject({
      recordingAsked: false,
      transcriptAsked: false,
      error: 'Meta refused to record this call',
    });
  });

  it('is tried again with longer breaks, one part without the other', async () => {
    await talk();
    await soundReady();
    await wordsReady();
    files.delete('media-sound');
    const now = later(1_000);
    expect(await fetchCallFiles(now)).toEqual({ done: 0, again: 1 });
    expect(call()).toMatchObject({
      recordingState: 'pending',
      transcriptState: 'stored',
      summaryState: 'stored',
      fetchTries: 1,
      nextFetchAt: new Date(now.getTime() + 60_000),
    });
    files.set('media-sound', { body: sound, type: 'audio/ogg' });
    expect(await fetchCallFiles(now)).toEqual({ done: 0, again: 0 });
    expect(await fetchCallFiles(later(62_000))).toEqual({ done: 1, again: 0 });
    expect(call()).toMatchObject({ recordingState: 'stored', nextFetchAt: null });
    expect(askAI).toHaveBeenCalledTimes(1);
  });

  it('is given up when Meta has deleted it', async () => {
    await talk();
    await soundReady();
    files.clear();
    await fetchCallFiles(later(8 * 24 * HOUR));
    expect(call()).toMatchObject({ recordingState: 'failed', nextFetchAt: null });
  });

  it('is refused when it arrives damaged, or from somewhere else', async () => {
    await talk();
    await soundReady();
    files.get('media-sound')!.sha256 = '0'.repeat(64);
    await fetchCallFiles(later(1_000));
    callMedia.mockResolvedValue({ url: 'https://evil.example/x', mimeType: null, sha256: null });
    fetchMock.mockClear();
    await fetchCallFiles(later(HOUR));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(disk.files.size).toBe(0);
    expect(call()).toMatchObject({ recordingState: 'pending', fetchTries: 2 });
  });

  it('has no summary when the client has no AI or no budget left', async () => {
    askAI.mockRejectedValue(new HttpError(402, 'The AI budget is used up'));
    await talk();
    await wordsReady();
    expect(await fetchCallFiles(later(1_000))).toEqual({ done: 1, again: 0 });
    expect(call()).toMatchObject({ transcriptState: 'stored', summaryState: 'skipped' });
  });

  it('is removed with all that belongs to it, also while it is on its way', async () => {
    await talk();
    await soundReady();
    await wordsReady();
    await fetchCallFiles(later(1_000));
    await service.deleteFiles(id());
    expect(disk.files.size).toBe(0);
    expect(call()).toMatchObject({
      recordingState: 'deleted',
      recordingKey: null,
      transcriptState: 'deleted',
      transcript: null,
      summaryState: 'deleted',
    });

    // Deleted during the download: what arrives is thrown away.
    Object.assign(call(), { recordingState: 'pending', nextFetchAt: new Date() });
    callMedia.mockImplementationOnce(async () => {
      await service.deleteFiles(id());
      return {
        url: 'https://lookaside.fbsbx.com/media-sound',
        mimeType: 'audio/ogg',
        sha256: null,
      };
    });
    await fetchCallFiles(later(1_000));
    expect(disk.files.size).toBe(0);
    expect(call()).toMatchObject({ recordingState: 'deleted', recordingKey: null });
  });

  it('goes after the days that are set, and the summary stays', async () => {
    await talk();
    await soundReady();
    await wordsReady();
    await fetchCallFiles(later(1_000));
    await settings.save(OWNER, String(db.numbers[0].id), { keepDays: 30 });
    expect(await cleanUpCallFiles(later(29 * 24 * HOUR))).toEqual({ removed: 0 });
    expect(await cleanUpCallFiles(later(31 * 24 * HOUR))).toEqual({ removed: 1 });
    expect(await cleanUpCallFiles(later(31 * 24 * HOUR))).toEqual({ removed: 0 });
    expect(disk.files.size).toBe(0);
    expect(call()).toMatchObject({ transcript: null, summaryState: 'stored' });

    // The same days when the number is not connected any more.
    Object.assign(call(), { transcriptState: 'stored', transcript: 'x' });
    db.numbers.length = 0;
    expect(await cleanUpCallFiles(later(29 * 24 * HOUR))).toEqual({ removed: 0 });
    expect(await cleanUpCallFiles(later(31 * 24 * HOUR))).toEqual({ removed: 1 });
  });

  it('keeps the days of its own client when the number has gone to another one', async () => {
    db.numbers[0].callsKeepDays = 7;
    await talk();
    Object.assign(db.numbers[0], { customerId: 'client-b', callsKeepDays: 90 });
    await settings.save({ ...OWNER, customerId: 'client-b' }, String(db.numbers[0].id), {
      keepDays: 365,
    });
    expect(call().keepDays).toBe(7);
  });
});

describe('a call that we make', () => {
  beforeEach(() => {
    db.numbers[0].callsOutbound = true;
    db.chats.push({
      id: CHAT,
      organizationId: ORG,
      customerId: CLIENT,
      waId: PERSON,
      crmNumberId: '',
      assigneeId: null,
      contactName: 'Cora',
      lastInboundAt: null,
      lastCallAt: null,
    });
  });
  const start = () => service.start(CHAT, 'v=0 ours');

  it('rings, is taken, and ends, all the way', async () => {
    db.numbers[0].callsRecord = true;
    const started = await start();
    expect(started).toEqual({ id: id() });
    expect(meta.asked).toEqual([
      { action: 'connect', call_id: id(), sdp: 'v=0 ours', keeps: ['recording'] },
    ]);
    expect(call()).toMatchObject({
      direction: 'outbound',
      startedById: 'mia',
      metaCallId: 'wacid.ours',
      recordingAsked: true,
    });
    expect(await service.beat(id())).toEqual({ status: 'ringing', answer: null });
    expect(await service.ringing()).toEqual([]);

    await ours('connect', picksUp);
    expect(await service.beat(id())).toEqual({ status: 'ringing', answer: 'v=0 theirs' });
    expect(repositoryFake.opensWindow).not.toHaveBeenCalled();
    await status('RINGING');
    await status('ACCEPTED');
    expect(await service.beat(id())).toEqual({ status: 'answered', answer: 'v=0 theirs' });
    // Taking our call opens Meta's 24 hours too.
    expect(repositoryFake.opensWindow).toHaveBeenCalledExactlyOnceWith(CHAT, expect.any(Date));

    await ours('terminate', talked(12));
    expect(await service.beat(id())).toEqual({ status: 'ended', answer: null });
    expect(call().durationSec).toBe(12);
    expect(alertAboutChat).not.toHaveBeenCalled();
  });

  it.each([
    ['declined', () => status('REJECTED')],
    ['missed', () => ours('terminate', { status: 'COMPLETED' })],
    ['failed', () => ours('terminate', { status: ['FAILED'] })],
  ])('that they do not take is %s, and no missed call of theirs', async (as, end) => {
    await start();
    await end();
    await ours('terminate');
    expect(call().status).toBe(as);
    expect(repositoryFake.opensWindow).not.toHaveBeenCalled();
    expect(alertAboutChat).not.toHaveBeenCalled();
  });

  it('knows events that are faster than Meta’s answer, by our own id', async () => {
    meta.answer.mockImplementationOnce(() => status('RINGING', true));
    await start();
    expect(call()).toMatchObject({ metaCallId: 'wacid.ours', status: 'ringing' });
  });

  it('has sound also when Meta’s answer takes much longer than its events', async () => {
    // The whole event is over before our call has a name.
    meta.answer.mockImplementationOnce(() => ours('connect', picksUp));
    await start();
    expect(call()).toMatchObject({ metaCallId: 'wacid.ours', remoteSdp: 'v=0 theirs' });
    expect(held.size).toBe(0);
  });

  it('and events without our id, once Meta’s answer is there', async () => {
    let event: Promise<void> | undefined;
    meta.answer.mockImplementationOnce(async () => {
      event = ours('connect', picksUp);
    });
    await start();
    await event;
    expect(call().remoteSdp).toBe('v=0 theirs');
  });

  it('that we hang up while it rings is ended at Meta', async () => {
    await start();
    await service.end(id());
    expect(call().status).toBe('missed');
    expect(meta.asked.at(-1)).toEqual({ action: 'terminate', call_id: 'wacid.ours' });
  });

  it('that Meta never answered for, but did start, is ended by its first event with our id', async () => {
    meta.answer.mockRejectedValueOnce(new Error('timeout'));
    await expect(start()).rejects.toMatchObject({ status: 502 });
    expect(call()).toMatchObject({ status: 'failed', metaCallId: null });
    // Nothing in this one says whose call it is.
    await ours('connect', picksUp);
    expect(meta.asked).toHaveLength(1);
    await status('RINGING', true);
    expect(meta.asked.at(-1)).toEqual({ action: 'terminate', call_id: 'wacid.ours' });
    expect(call().status).toBe('failed');
  });

  it('is not made when it may not be', async () => {
    const refused = async (code: number) => {
      await expect(start()).rejects.toMatchObject({ status: code });
      expect(meta.asked).toEqual([]);
    };
    meta.permission = { canCall: false, canAsk: true };
    await refused(422);
    meta.permission = { canCall: true, canAsk: false };

    for (const off of [{ callsOutbound: false }, { callsEnabled: false }]) {
      const { callsOutbound, callsEnabled } = db.numbers[0];
      Object.assign(db.numbers[0], off);
      await refused(422);
      Object.assign(db.numbers[0], { callsOutbound, callsEnabled });
    }
    db.crmLinks.push({ phoneNumberId: NUMBER, organizationId: ORG });
    await refused(422);
    db.crmLinks.length = 0;

    access.can = ['draft'];
    await refused(404);
    access.can = ['inbox'];
    access.ownOnly = true;
    db.chats[0].assigneeId = 'noah';
    await refused(404);
    access.ownOnly = false;

    db.calls.push({ id: 'live', conversationId: CHAT, status: 'answered' });
    await refused(409);
  });

  it('is only for whoever started it to end', async () => {
    await start();
    access.person = 'noah';
    await expect(service.end(id())).rejects.toMatchObject({ status: 404 });
    await expect(service.beat(id())).rejects.toMatchObject({ status: 404 });
  });

  it('ends when the browser that started it goes away', async () => {
    await start();
    expect(await sweepCalls(later(30_000))).toMatchObject({ ended: 0 });
    expect(await sweepCalls(later(50_000))).toMatchObject({ ended: 1, missed: 0 });
    expect(call().status).toBe('missed');
    expect(meta.asked.at(-1)).toMatchObject({ action: 'terminate' });
    expect(alertAboutChat).not.toHaveBeenCalled();
  });
});

describe('asking whether we may call', () => {
  beforeEach(() => {
    db.numbers[0].callsOutbound = true;
    db.chats.push({
      id: CHAT,
      organizationId: ORG,
      customerId: CLIENT,
      waId: PERSON,
      crmNumberId: '',
      assigneeId: null,
      lastInboundAt: null,
      lastCallAt: null,
    });
    meta.permission = { canCall: false, canAsk: true };
  });

  it('shows the question first, then sends just that', async () => {
    const { state, text } = await service.permission(CHAT);
    expect(state).toBe('ask');
    expect(fetchMock).not.toHaveBeenCalled();

    // They called an hour ago, so the 24 hours are open without a message.
    db.chats[0].lastCallAt = later(-HOUR);
    await service.askPermission(CHAT);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({
      to: PERSON,
      type: 'interactive',
      interactive: {
        type: 'call_permission_request',
        action: { name: 'call_permission_request' },
        body: { text },
      },
    });
    expect(repositoryFake.createMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'interactive', body: `Asked to call: ${text}` })
    );
  });

  it('sends nothing outside the 24 hours, too often, or when they said yes', async () => {
    await expect(service.askPermission(CHAT)).rejects.toMatchObject({ status: 422 });
    db.chats[0].lastCallAt = later(-HOUR);
    meta.permission = { canCall: false, canAsk: false };
    expect(await service.permission(CHAT)).toMatchObject({ state: 'no' });
    await expect(service.askPermission(CHAT)).rejects.toMatchObject({ status: 422 });
    meta.permission = { canCall: true, canAsk: false };
    expect(await service.permission(CHAT)).toEqual({ state: 'allowed', text: null });
    await expect(service.askPermission(CHAT)).rejects.toMatchObject({ status: 409 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
