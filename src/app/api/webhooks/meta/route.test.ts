import { beforeEach, describe, expect, it, vi } from 'vitest';

const { ingest, record, queue, assertSignature } = vi.hoisted(() => ({
  ingest: vi.fn(),
  record: vi.fn(),
  queue: vi.fn(),
  assertSignature: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/modules/social/server/whatsapp/whatsapp-webhook.service', () => ({
  whatsappWebhookService: { assertSignature },
}));
vi.mock('@/modules/social/server/inbox/inbox.service', () => ({
  inboxService: { ingestPageWebhook: ingest },
}));
vi.mock('@/modules/social/server/meta-events/meta-event.service', () => ({
  metaEventService: { record },
}));
vi.mock('@/modules/social/server/meta-events/meta-event.queue', () => ({
  queueMetaEvents: queue,
}));

import { HttpError } from '@/shared/server/http-error';
import { POST } from './route';

const post = (body: unknown) =>
  POST(
    new Request('http://localhost/x', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }) as never
  );

describe('POST /api/webhooks/meta', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    ingest.mockResolvedValue({ stored: 0 });
    record.mockResolvedValue({ stored: 0, open: 0 });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it.each([
    ['no JSON', '<xml>'],
    ['null', 'null'],
    ['a list', []],
    ['an object without entries', { object: 'page' }],
    ['entries that are no list', { object: 'page', entry: 'x' }],
    [
      'broken entries',
      { object: 'page', entry: [null, 1, { id: 'p', messaging: [null], changes: [7] }] },
    ],
    [
      'a change without a value',
      { object: 'instagram', entry: [{ id: 'i', changes: [{ field: 'comments' }] }] },
    ],
    [
      'ad notices',
      { object: 'ad_account', entry: [{ id: '1', changes: [{ field: 'x', value: 1 }] }] },
    ],
    ['an unknown object', { object: 'moon', entry: [{ id: '1' }] }],
  ])('answers 200 to %s', async (_name, body) => {
    expect((await post(body)).status).toBe(200);
  });

  it('gives the inbox what it always got', async () => {
    const entry = {
      id: 'page-1',
      time: 1,
      messaging: [{ sender: { id: 'u' }, message: { mid: 'm', text: 'Hi' } }],
      changes: [{ field: 'leadgen', value: { leadgen_id: 'l' } }],
    };
    ingest.mockResolvedValue({ stored: 2 });
    const response = await post({ object: 'page', entry: [entry] });
    expect(await response.json()).toEqual({ ok: true, stored: 2 });
    expect(ingest).toHaveBeenCalledWith({ object: 'page', entry: [entry] });
    expect(queue).not.toHaveBeenCalled();
  });

  it('queues the events after the inbox is done, so the chat exists', async () => {
    record.mockResolvedValue({ stored: 1, open: 1 });
    await post({ object: 'page', entry: [] });
    expect(queue).toHaveBeenCalledTimes(1);
    expect(ingest.mock.invocationCallOrder[0]).toBeLessThan(queue.mock.invocationCallOrder[0]!);
  });

  it('counts a shape the inbox cannot read as done, but not a database that is down', async () => {
    ingest.mockRejectedValue(new TypeError('x is not a function'));
    expect((await post({ object: 'page', entry: [] })).status).toBe(200);
    ingest.mockRejectedValue(new Error('db down'));
    expect((await post({ object: 'page', entry: [] })).status).toBe(500);
  });

  it('saves nothing without Meta’s signature', async () => {
    assertSignature.mockImplementation(() => {
      throw new HttpError(401, 'Bad signature');
    });
    expect((await post({ object: 'page', entry: [] })).status).toBe(401);
    expect(record).not.toHaveBeenCalled();
    expect(ingest).not.toHaveBeenCalled();
  });
});
