import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({
  META_GRAPH_VERSION: 'v26.0',
  APP_URL: 'https://social.example.com',
  SESSION_SECRET: 'test-secret-test-secret-test-secret',
}));
vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => env }));

const db = vi.hoisted(() => ({
  integration: vi.fn(),
  thread: vi.fn(),
  threadUpdate: vi.fn(),
  messageCreate: vi.fn(),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialIntegration: { findFirst: db.integration },
    socialInboxThread: { findFirst: db.thread, update: db.threadUpdate },
    socialInboxMessage: { create: db.messageCreate },
    socialInboxAutoSettings: { findFirst: async () => null },
  },
}));
vi.mock('../ai/claude.client', () => ({ askClaude: vi.fn(), isClaudeConfigured: () => false }));
vi.mock('../integrations/integration.service', () => ({
  integrationService: { getAccessToken: async () => 'token' },
}));
vi.mock('../integrations/integration.repository', () => ({ integrationRepository: {} }));
vi.mock('../notifications/notification.service', () => ({ notificationService: {} }));
vi.mock('../whatsapp/lead-whatsapp.service', () => ({ leadWhatsAppService: {} }));
vi.mock('../podocrm/podocrm-lead-sync.service', () => ({ podoCrmLeadSyncService: {} }));

const saved = vi.hoisted(() => [] as { bytes: Buffer; extension: string }[]);
vi.mock('../storage/storage.factory', () => ({
  getStorage: () => ({
    save: async (body: ReadableStream<Uint8Array>, { extension }: { extension: string }) => {
      saved.push({ bytes: Buffer.from(await new Response(body).arrayBuffer()), extension });
      const key = `2026/12/file-${saved.length}.${extension}`;
      return { key, url: `/api/social/media/files/${key}` };
    },
  }),
}));

import { organizationScope } from '@/shared/server/client-scope';
import { inboxService } from './inbox.service';

const scope = organizationScope('org-1', 'client-1');
const fetchMock = vi.fn();
const HOUR = 3_600_000;
const inbound = (kind: 'comment' | 'dm', hoursAgo: number) => ({
  id: `${kind}-${hoursAgo}`,
  direction: 'inbound',
  kind,
  externalId: `${kind}-${hoursAgo}`,
  body: 'Hi',
  createdAt: new Date(Date.now() - hoursAgo * HOUR),
});
const chat = (over: Record<string, unknown> = {}) => ({
  id: 'thread-1',
  organizationId: 'org-1',
  customerId: 'client-1',
  platform: 'instagram',
  kind: 'dm',
  channelInternalId: 'ig-1',
  externalId: 'person-1',
  lastMessageAt: new Date(),
  slaDueAt: null,
  firstResponseAt: null,
  closedAt: null,
  messages: [inbound('dm', 1)],
  ...over,
});

const PDF = Buffer.from('%PDF-1.7 prices');
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(12)]);
const picture = (format: 'jpeg' | 'png' | 'webp' | 'gif') =>
  sharp({ create: { width: 8, height: 6, channels: 3, background: '#c33' } })
    .toFormat(format)
    .toBuffer();

const upload = (bytes: Buffer, fileName = 'file', declaredSize?: number) =>
  inboxService.uploadFile(scope, 'thread-1', {
    fileName,
    body: new Blob([new Uint8Array(bytes)]).stream(),
    declaredSize,
  });
const tokenOf = async (bytes: Buffer, name?: string) => (await upload(bytes, name)).token;

const requests = () =>
  fetchMock.mock.calls.map(([url, init]) => ({
    path: (url as URL).pathname,
    body: JSON.parse(String((init as RequestInit).body)),
  }));
const refuse = (message: string) =>
  Response.json({ error: { message, code: 100 } }, { status: 400 });

beforeEach(() => {
  vi.clearAllMocks();
  saved.length = 0;
  env.APP_URL = 'https://social.example.com';
  let sent = 0;
  fetchMock.mockReset().mockImplementation(async () => {
    sent += 1;
    return Response.json({ message_id: `mid-${sent}` });
  });
  vi.stubGlobal('fetch', fetchMock);
  db.thread.mockResolvedValue(chat());
  db.integration.mockResolvedValue({
    id: 'int-1',
    providerIdentifier: 'instagram',
    internalId: 'ig-1',
    additionalSettings: { facebookPageId: 'page-1' },
  });
  let stored = 0;
  db.messageCreate.mockImplementation(async ({ data }) => {
    stored += 1;
    return { id: `m-${stored}`, createdAt: new Date(), ...data };
  });
  db.threadUpdate.mockImplementation(async ({ data }) => ({ ...chat(), ...data, labels: [] }));
});
afterEach(() => vi.unstubAllGlobals());

describe('inboxService.uploadFile', () => {
  it('sends nothing, and only finds a chat inside the scope', async () => {
    await upload(await picture('jpeg'), 'a.jpg');
    expect(db.thread.mock.calls[0][0].where).toEqual({
      AND: [{ organizationId: 'org-1', customerId: { in: ['client-1'] } }, { id: 'thread-1' }],
    });
    expect(fetchMock).not.toHaveBeenCalled();

    db.thread.mockResolvedValue(null);
    await expect(upload(PDF)).rejects.toMatchObject({ status: 404 });
    expect(saved).toHaveLength(1);
  });

  it('keeps what Meta takes and turns other pictures into JPEG', async () => {
    const png = await picture('png');
    await upload(png);
    expect(saved[0]).toEqual({ bytes: png, extension: 'png' });

    const webp = await upload(await picture('webp'), 'a.webp');
    expect(webp).toMatchObject({ file: { type: 'image', name: 'a.webp' }, note: null });
    expect(saved[1].extension).toBe('jpg');
    expect((await sharp(saved[1].bytes).metadata()).format).toBe('jpeg');

    expect((await upload(MP4)).file.type).toBe('video');
    expect((await upload(PDF)).file.type).toBe('file');
  });

  it('says that a GIF stands still on Instagram, and leaves it alone on Facebook', async () => {
    const gif = await picture('gif');
    expect((await upload(gif)).note).toMatch(/still picture/);
    db.thread.mockResolvedValue(chat({ platform: 'facebook' }));
    expect((await upload(gif)).note).toBeNull();
    expect(saved.map(({ extension }) => extension)).toEqual(['jpg', 'gif']);
  });

  it.each([
    ['a Word file', Buffer.from('PK\u0003\u0004 something else'), undefined, 415, /Attach a photo/],
    ['a HEIC photo', Buffer.from('0000ftypheic00000000'), undefined, 415, /HEIC/],
    ['a broken picture', Buffer.from('RIFF0000WEBPnot a picture'), undefined, 415, /could not be/],
    ['a file over 25 MB', PDF, 26 * 1024 * 1024, 413, /25 MB/],
    [
      'one that lies about its size',
      Buffer.concat([PDF, Buffer.alloc(25 * 1024 * 1024)]),
      10,
      413,
      /25 MB/,
    ],
  ])('refuses %s', async (_name, bytes, declared, status, message) => {
    const attempt = upload(bytes, 'x', declared);
    await expect(attempt).rejects.toMatchObject({ status });
    await expect(attempt).rejects.toThrow(message);
    expect(saved).toHaveLength(0);
  });

  it('refuses a website chat', async () => {
    db.thread.mockResolvedValue(chat({ platform: 'website' }));
    await expect(upload(PDF)).rejects.toThrow('cannot be sent in this chat');
  });
});

describe('inboxService.reply with files', () => {
  it('sends each file as its own message with a public address, then the text', async () => {
    const files = [
      await tokenOf(await picture('jpeg'), 'a.jpg'),
      await tokenOf(MP4, 'b.mp4'),
      await tokenOf(PDF, 'prices.pdf'),
    ];
    const result = await inboxService.reply(scope, 'thread-1', 'Our prices', { files });

    const address = 'https://social.example.com/api/social/media/files/2026/12';
    expect(requests().every(({ path }) => path === '/v26.0/page-1/messages')).toBe(true);
    expect(requests().map(({ body }) => body.message)).toEqual([
      { attachment: { type: 'image', payload: { url: `${address}/file-1.jpg` } } },
      { attachment: { type: 'video', payload: { url: `${address}/file-2.mp4` } } },
      { attachment: { type: 'file', payload: { url: `${address}/file-3.pdf` } } },
      { text: 'Our prices' },
    ]);
    expect(requests()[0].body).toMatchObject({
      recipient: { id: 'person-1' },
      messaging_type: 'RESPONSE',
    });
    // Every message has its own id, so Meta's echo of it is recognised.
    expect(db.messageCreate.mock.calls.map(([{ data }]) => [data.externalId, data.body])).toEqual([
      ['mid-1', '[Image]'],
      ['mid-2', '[Video]'],
      ['mid-3', '[File] prices.pdf'],
      ['mid-4', 'Our prices'],
    ]);
    // Nothing but these three fields is stored.
    expect(db.messageCreate.mock.calls[2][0].data.media).toEqual([
      { type: 'file', url: '/api/social/media/files/2026/12/file-3.pdf', name: 'prices.pdf' },
    ]);
    expect(result.unsent).toBeNull();
    expect(result.message.body).toBe('Our prices');
    expect(result.messages).toHaveLength(4);
    expect(result.messages[2]).toMatchObject({ body: '', media: [{ name: 'prices.pdf' }] });
  });

  it('sends files without any text', async () => {
    const files = [await tokenOf(PDF, 'prices.pdf')];
    const result = await inboxService.reply(scope, 'thread-1', '', { files });
    expect(result.messages).toHaveLength(1);
    expect(db.threadUpdate.mock.calls[0][0].data.lastPreview).toBe('[File] prices.pdf');
  });

  it('stops at the file Meta refuses and says what is left', async () => {
    const jpg = await picture('jpeg');
    const files = [await tokenOf(jpg), await tokenOf(jpg), await tokenOf(MP4)];
    fetchMock
      .mockImplementationOnce(async () => Response.json({ message_id: 'mid-1' }))
      .mockImplementationOnce(async () => refuse('Upload attachment failure.'));
    const result = await inboxService.reply(scope, 'thread-1', 'See', { files });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(db.messageCreate).toHaveBeenCalledTimes(1);
    expect(result.unsent).toEqual({
      files: files.slice(1),
      text: 'See',
      reason: 'Meta: Upload attachment failure.',
    });
    expect(db.threadUpdate.mock.calls[0][0].data.lastPreview).toBe('[Image]');

    // The rest alone goes out on the next try.
    fetchMock.mockClear();
    const { files: rest, text } = result.unsent!;
    const again = await inboxService.reply(scope, 'thread-1', text, { files: rest });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(again.unsent).toBeNull();
  });

  it('sends no file twice when the answer of the first try got lost', async () => {
    const files = [await tokenOf(PDF, 'prices.pdf'), await tokenOf(MP4, 'shop.mp4')];
    await inboxService.reply(scope, 'thread-1', '', { files: files.slice(0, 1) });
    const [{ data }] = db.messageCreate.mock.calls[0];
    db.thread.mockResolvedValue(chat({ messages: [inbound('dm', 1), data] }));
    fetchMock.mockClear();

    await expect(inboxService.reply(scope, 'thread-1', 'Hi', { files })).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('Already sent in this chat: prices.pdf.'),
    });
    expect(fetchMock).not.toHaveBeenCalled();
    // The same picture picked again is an upload of its own, and may go out again.
    const again = [await tokenOf(PDF, 'prices.pdf'), files[1]];
    await inboxService.reply(scope, 'thread-1', '', { files: again });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('starts no new part once Meta takes too long', async () => {
    const files = [await tokenOf(PDF), await tokenOf(MP4)];
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    fetchMock.mockImplementationOnce(async () => {
      clock.mockReturnValue(now + 31_000);
      return Response.json({ message_id: 'mid-1' });
    });
    const result = await inboxService.reply(scope, 'thread-1', '', { files });
    clock.mockRestore();
    expect(result.unsent).toMatchObject({ files: [files[1]], reason: 'Meta is slow right now.' });
  });

  it('is an ordinary error when nothing went out', async () => {
    const files = [await tokenOf(PDF)];
    fetchMock.mockImplementation(async () => refuse('No'));
    await expect(inboxService.reply(scope, 'thread-1', 'Hi', { files })).rejects.toThrow(
      'Meta: No'
    );
    expect(db.messageCreate).not.toHaveBeenCalled();
    expect(db.threadUpdate).not.toHaveBeenCalled();
  });

  it.each([
    [
      'under a comment',
      chat({ kind: 'comment', messages: [inbound('comment', 1)] }),
      /only go in a private message/,
    ],
    [
      'as the first private message after a comment',
      chat({ messages: [inbound('comment', 1)] }),
      /can only be text/,
    ],
    ['to someone who never wrote', chat({ messages: [] }), /written to you directly/],
  ])('refuses files %s before anything goes out', async (_name, thread, message) => {
    const files = [await tokenOf(PDF)];
    db.thread.mockResolvedValue(thread);
    await expect(inboxService.reply(scope, 'thread-1', 'Hi', { files })).rejects.toThrow(message);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['instagram', 'न'.repeat(334)],
    ['facebook', 'a'.repeat(2000)],
  ])('refuses text that is too long for %s before the files go out', async (platform, text) => {
    db.thread.mockResolvedValue(chat({ platform }));
    const files = [await tokenOf(PDF)];
    await expect(inboxService.reply(scope, 'thread-1', text, { files })).rejects.toThrow('longer');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a file of another chat, another workspace, or a made-up one', async () => {
    const mine = await tokenOf(PDF);
    for (const other of [{ id: 'thread-2' }, { organizationId: 'org-2' }]) {
      db.thread.mockResolvedValue(chat(other));
      await expect(inboxService.reply(scope, 'thread-1', 'Hi', { files: [mine] })).rejects.toThrow(
        'Attach it again'
      );
    }
    db.thread.mockResolvedValue(chat());
    await expect(
      inboxService.reply(scope, 'thread-1', 'Hi', { files: [mine, 'made-up'] })
    ).rejects.toThrow('Attach it again');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('says so when Meta cannot reach this computer', async () => {
    const files = [await tokenOf(PDF)];
    env.APP_URL = 'http://localhost:3000';
    await expect(inboxService.reply(scope, 'thread-1', '', { files })).rejects.toThrow('APP_URL');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('inboxService.getThread', () => {
  const blocked = async (messages: object[]) => {
    db.thread.mockResolvedValue(chat({ messages, notes: [] }));
    return (await inboxService.getThread(scope, 'thread-1'))?.filesBlockedReason;
  };

  it('tells the composer whether files can go', async () => {
    expect(await blocked([inbound('dm', 1)])).toBeNull();
    expect(await blocked([inbound('comment', 1)])).toMatch(/can only be text/);
  });
});
