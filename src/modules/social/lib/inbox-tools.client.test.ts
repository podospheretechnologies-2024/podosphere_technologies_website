import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bulkUpdateInbox,
  canEditSavedReply,
  loadForScope,
  minutesText,
  savedRepliesFor,
  saveSavedReply,
} from './inbox-tools.client';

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

  it('loads for the client on the screen, also when another tab picked a different one', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => Response.json([]));
    vi.stubGlobal('fetch', fetchMock);
    await loadForScope(['/api/social/saved-replies', 'client-1']);
    await loadForScope(['/api/social/saved-replies', 'all']);
    expect(fetchMock.mock.calls.map(([, init]) => init.headers)).toEqual([
      { 'x-podo-client': 'client-1' },
      { 'x-podo-client': '' },
    ]);
  });

  it('never offers another client’s saved replies in a chat', () => {
    const reply = (id: string, customerId: string | null) => ({
      id,
      customerId,
      title: 'Price',
      body: 'Hi',
    });
    const replies = [reply('all', null), reply('a', 'client-1'), reply('b', 'client-2')];
    const idsFor = (clientId: string | null) =>
      savedRepliesFor(replies, clientId).map(({ id }) => id);
    expect(idsFor('client-1')).toEqual(['all', 'a']);
    expect(idsFor(null)).toEqual(['all']);
  });

  describe('bulkUpdateInbox', () => {
    const ids = Array.from({ length: 150 }, (_, index) => `chat-${index}`);

    it('works through more than 100 chats and adds up the results', async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(Response.json({ updated: 99, skipped: 1 }))
        .mockResolvedValueOnce(Response.json({ updated: 50, skipped: 0 }));
      vi.stubGlobal('fetch', fetchMock);
      expect(await bulkUpdateInbox(ids, { action: 'close' }, vi.fn())).toEqual({
        updated: 149,
        skipped: 1,
      });
      const sent = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body));
      expect(sent).toEqual([
        { action: 'close', ids: ids.slice(0, 100) },
        { action: 'close', ids: ids.slice(100) },
      ]);
    });

    it('reports the chats that were changed before a later part failed', async () => {
      const onChanged = vi.fn();
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValueOnce(Response.json({ updated: 100, skipped: 0 }))
          .mockResolvedValueOnce(Response.json({ error: 'Down' }, { status: 500 }))
      );
      await expect(bulkUpdateInbox(ids, { action: 'close' }, onChanged)).rejects.toThrow('Down');
      expect(onChanged.mock.calls).toEqual([[ids.slice(0, 100)]]);
    });
  });
});
