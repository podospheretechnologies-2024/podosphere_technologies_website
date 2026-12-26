import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/lib/fetcher';
import { CONFIRM_MOVE, saveWithMoves } from './client-move';

const CHANNELS = `These channels already belong to another client: Page (on Shop). ${CONFIRM_MOVE}`;
const AGENCY = `Main is marked as the agency's own ad account. ${CONFIRM_MOVE}`;

/** A server that wants a yes to each question. */
const server = (...questions: string[]) =>
  vi.fn(async (confirmed: string[]) => {
    const open = questions.find((question) => !confirmed.includes(question));
    if (open) throw new ApiError(409, open);
  });

describe('moving a channel or ad account from another client', () => {
  it('asks about each move by name and saves after the yes', async () => {
    const send = server(CHANNELS, AGENCY);
    const ask = vi.fn<(question: string) => boolean>(() => true);
    await saveWithMoves(send, ask);
    expect(ask.mock.calls.map(([text]) => text.split('\n')[0].trim())).toEqual([
      'These channels already belong to another client: Page (on Shop).',
      "Main is marked as the agency's own ad account.",
    ]);
    expect(send).toHaveBeenLastCalledWith([CHANNELS, AGENCY]);
  });

  it('stops at a no', async () => {
    const send = server(CHANNELS);
    await expect(saveWithMoves(send, () => false)).rejects.toThrow('already belong');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('does not ask about other errors', async () => {
    const ask = vi.fn<(question: string) => boolean>(() => true);
    const send = async () => {
      throw new ApiError(409, 'That approver email already has portal access');
    };
    await expect(saveWithMoves(send, ask)).rejects.toThrow('approver email');
    expect(ask).not.toHaveBeenCalled();
  });
});
