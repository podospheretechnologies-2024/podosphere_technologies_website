import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiFetch, ApiError } from '@/shared/lib/fetcher';
import type { AssetMove } from '../types/client';
import { describeMove, movesToConfirm } from './clients.client';

const MOVE: AssetMove = {
  kind: 'channel',
  id: 'ch-1',
  name: 'Acme Page',
  fromClient: 'Francoleone',
  agency: false,
  follows: { posts: 1, threads: 0, leads: 3 },
};

describe('confirming a move', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads the moves out of a refused request', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(Response.json({ error: 'Confirm', moves: [MOVE] }, { status: 409 }))
    );
    const error = await apiFetch('/api/social/clients').catch((reason: unknown) => reason);
    expect(movesToConfirm(error)).toEqual([MOVE]);
  });

  it('leaves every other error alone', () => {
    expect(movesToConfirm(new ApiError(409, 'That approver email already has access', {}))).toBeNull();
    expect(movesToConfirm(new ApiError(400, 'Bad', { moves: [MOVE] }))).toBeNull();
    expect(movesToConfirm(new Error('offline'))).toBeNull();
  });

  it('says where it is now and what goes along', () => {
    expect(describeMove(MOVE)).toBe('Channel, now on Francoleone. Moves with it: 1 post, 3 leads.');
    expect(
      describeMove({ kind: 'meta_ad', id: 'act_1', name: 'Ads', fromClient: null, agency: true })
    ).toBe("Meta ad account, not on a client yet. Marked as the agency's own ad account.");
  });
});
