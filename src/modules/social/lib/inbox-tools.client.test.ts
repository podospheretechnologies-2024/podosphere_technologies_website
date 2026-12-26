import { afterEach, describe, expect, it, vi } from 'vitest';
import { canEditSavedReply, minutesText, saveSavedReply } from './inbox-tools.client';

afterEach(() => vi.unstubAllGlobals());

describe('inbox tools', () => {
  it('writes answer times the way people say them', () => {
    expect([0, 25, 60, 190, 2880, 3180].map(minutesText)).toEqual([
      'under 1 min',
      '25 min',
      '1 h',
      '3 h 10 min',
      '2 days',
      '2 days 5 h',
    ]);
  });

  it('offers a reply for everyone for editing only under all clients', () => {
    expect(canEditSavedReply('all', null)).toBe(true);
    expect(canEditSavedReply('client-1', null)).toBe(false);
    expect(canEditSavedReply('client-1', 'client-1')).toBe(true);
    expect(canEditSavedReply('unassigned', null)).toBe(true);
  });

  it('saves for the client on the screen, or for everyone', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => Response.json({}));
    vi.stubGlobal('fetch', fetchMock);
    await saveSavedReply('client-1', { title: 'Price', body: 'Hi' });
    await saveSavedReply('all', { title: 'Price', body: 'Hi' }, 'reply-1');
    const [create, update] = fetchMock.mock.calls;
    expect(create[1]).toMatchObject({ method: 'POST', headers: { 'x-podo-client': 'client-1' } });
    expect(update[0]).toBe('/api/social/saved-replies/reply-1');
    expect(update[1]).toMatchObject({ method: 'PUT', headers: { 'x-podo-client': '' } });
  });
});
