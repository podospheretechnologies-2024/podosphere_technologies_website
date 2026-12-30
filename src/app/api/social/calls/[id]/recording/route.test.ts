import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError } from '@/shared/server/http-error';

vi.mock('server-only', () => ({}));
const recording = vi.fn();
const deleteFiles = vi.fn();
vi.mock('@/modules/social/server/whatsapp/whatsapp-call.service', () => ({
  whatsappCallService: {
    recording: (...args: unknown[]) => recording(...args),
    deleteFiles: (...args: unknown[]) => deleteFiles(...args),
  },
}));
vi.mock('@/modules/social/server/storage/storage.factory', () => ({
  getStorage: () => ({ readPrivate: async () => Buffer.from('0123456789') }),
}));
const requireRole = vi.fn();
vi.mock('@/shared/server/access', () => ({
  requireRole: (...args: unknown[]) => requireRole(...args),
}));
const logAudit = vi.fn();
vi.mock('@/shared/server/audit.service', () => ({
  logAudit: (...args: unknown[]) => logAudit(...args),
}));

import { DELETE, GET } from './route';

const ctx = { params: Promise.resolve({ id: 'call-1' }) };
const request = (headers?: HeadersInit) =>
  new Request('http://localhost/api/social/calls/call-1/recording', { headers }) as NextRequest;

beforeEach(() => {
  vi.resetAllMocks();
  recording.mockResolvedValue({
    key: 'folder/sound.ogg',
    mimeType: 'audio/ogg',
    startedAt: new Date('2026-01-02T10:00:00Z'),
  });
});

describe('the recording of a call', () => {
  it('plays from any place, and its address in the storage stays here', async () => {
    const response = await GET(request({ range: 'bytes=4-6' }), ctx);
    expect(response.status).toBe(206);
    expect(await response.text()).toBe('456');
    expect(response.headers.get('content-type')).toBe('audio/ogg');
    expect(response.headers.get('content-disposition')).toContain('call-2026-01-02.ogg');
    expect(JSON.stringify([...response.headers])).not.toContain('folder/');
    expect((await GET(request(), ctx)).status).toBe(200);
  });

  it('is not there for someone who may not see the chat', async () => {
    recording.mockRejectedValue(new HttpError(404, 'Call not found'));
    expect((await GET(request(), ctx)).status).toBe(404);
  });

  it('is removed by owners and admins only, and that is written down', async () => {
    requireRole.mockRejectedValueOnce(new HttpError(403, 'Admins only'));
    expect((await DELETE(request(), ctx)).status).toBe(403);
    expect(deleteFiles).not.toHaveBeenCalled();

    expect((await DELETE(request(), ctx)).status).toBe(204);
    expect(requireRole).toHaveBeenCalledWith('ADMIN');
    expect(deleteFiles).toHaveBeenCalledWith('call-1');
    expect(logAudit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ action: 'whatsapp_calls.recording_deleted', targetId: 'call-1' })
    );
  });
});
