import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: () => 'secret', encrypt: (v: string) => v }));
// The server's own number is the paired one here: it must never stand in for another number.
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ APP_URL: 'http://localhost', WHATSAPP_PHONE_NUMBER_ID: 'paired' }),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialPodoCrmWhatsAppSync: { findUnique: vi.fn(), findMany: vi.fn() },
    whatsAppMessage: { findMany: vi.fn() },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { podoCrmWhatsAppSyncService } from './podocrm-whatsapp-sync.service';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const LINK = {
  organizationId: 'org-1',
  phoneNumberId: 'paired',
  podocrmBaseUrl: 'https://crm.test/api',
  syncSecret: 'x',
};
const MESSAGES = [
  { id: 'm1', wamid: 'w1', phoneNumberId: 'paired', body: 'Hello from the paired number' },
  { id: 'm2', wamid: 'w2', phoneNumberId: 'other-client', body: 'Private to another client' },
  { id: 'm3', wamid: 'w3', phoneNumberId: null, body: 'Old, number unknown' },
].map((message) => ({
  ...message,
  organizationId: 'org-1',
  direction: 'outbound',
  type: 'text',
  status: 'sent',
  timestamp: new Date(),
  conversation: { waId: '919800000001', contactName: 'Asha' },
}));
const fetchMock = vi.fn();
const sentBodies = () => fetchMock.mock.calls.map(([, init]) => String(init.body)).join('\n');

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  fetchMock.mockImplementation(async () => Response.json({ success: true }));
  db.socialPodoCrmWhatsAppSync.findUnique.mockResolvedValue(LINK);
  db.socialPodoCrmWhatsAppSync.findMany.mockImplementation(async ({ where }) =>
    where.phoneNumberId === LINK.phoneNumberId ? [LINK] : []
  );
  db.whatsAppMessage.findMany.mockImplementation(async ({ where }) =>
    MESSAGES.filter((message) =>
      Object.entries(where).every(([key, value]) => message[key as keyof typeof message] === value)
    )
  );
});

describe('PodoCRM gets only what belongs to the paired number', () => {
  const echo = (phoneNumberId: string) =>
    podoCrmWhatsAppSyncService.echoOutbound('org-1', {
      phoneNumberId,
      wamid: 'wamid-1',
      to: '919800000001',
      type: 'text',
      text: 'Hi',
    });
  const status = (phoneNumberId: string | null) =>
    podoCrmWhatsAppSyncService.relayStatus({ phoneNumberId, wamid: 'wamid-1', status: 'read' });

  it('reports a message sent from the paired number', async () => {
    await echo('paired');
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe('https://crm.test/api/sync/whatsapp/echo');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      phone_number_id: 'paired',
      wamid: 'wamid-1',
      text: 'Hi',
    });
  });

  it("does not report a message sent from another client's number", async () => {
    await echo('other-client');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports delivered and read of the paired number only', async () => {
    await status('paired');
    expect(fetchMock).toHaveBeenCalledOnce();
    fetchMock.mockClear();
    await status('other-client');
    await status(null);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the chat history of the paired number only', async () => {
    await expect(podoCrmWhatsAppSyncService.syncHistory('org-1')).resolves.toMatchObject({
      attempted: 1,
      synced: 1,
    });
    expect(sentBodies()).toContain('Hello from the paired number');
    expect(sentBodies()).not.toMatch(/Private to another client|Old, number unknown/);
  });

  it('keeps to the paired number when the history has to go message by message', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith('/history') ? new Response('', { status: 404 }) : Response.json({ success: true })
    );
    await expect(podoCrmWhatsAppSyncService.syncHistory('org-1')).resolves.toMatchObject({
      mode: 'echo-fallback',
      synced: 1,
      skipped: 0,
    });
    expect(sentBodies()).not.toMatch(/Private to another client|Old, number unknown/);
  });
});
