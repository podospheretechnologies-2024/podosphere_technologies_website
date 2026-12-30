import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const { after, table, rows } = await vi.hoisted(async () => {
  const { fakeSavedAnswers } = await import('./saved-answer.fake');
  return { after: vi.fn(), ...fakeSavedAnswers() };
});
vi.mock('next/server', () => ({ after }));
vi.mock('@/shared/lib/prisma', () => ({ prisma: { socialSavedAnswer: table } }));

import {
  forgetSaved,
  LOCK_MS,
  purgeSaved,
  readSaved,
  refreshSaved,
  savedInfo,
  savedOrLoad,
  WaitUntilError,
  type SavedRef,
} from './saved-answer';
import { goOnOrStop, setStopping, StoppedError } from './stop';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const START = new Date('2026-12-29T06:00:00.000Z');
const ref: SavedRef = {
  organizationId: 'org',
  provider: 'meta_ads',
  accountId: 'acc',
  kind: 'audiences',
};

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const source = { source: 'Meta' as const };

/** A load that answers when the test says so. */
function slow<T>() {
  let answer!: (value: T) => void;
  let fail!: (error: unknown) => void;
  const load = vi.fn(
    () =>
      new Promise<T>((resolve, reject) => {
        answer = resolve;
        fail = reject;
      })
  );
  return { load, answer: (value: T) => answer(value), fail: (error: unknown) => fail(error) };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  rows.length = 0;
  after.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('savedOrLoad', () => {
  it('asks the API for what was never read, then never again for a day', async () => {
    const load = vi.fn(async () => ({ list: [1, 2] }));
    const first = await savedOrLoad(ref, load, source);
    expect(first.answer.payload).toEqual({ list: [1, 2] });
    expect(first.info).toEqual({ readAt: START.toISOString(), refreshing: false, notice: null });

    await wait(23 * HOUR);
    const second = await savedOrLoad(ref, load, source);
    expect(second.answer.payload).toEqual({ list: [1, 2] });
    expect(second.info.readAt).toBe(START.toISOString());
    expect(load).toHaveBeenCalledTimes(1);
    expect(after).not.toHaveBeenCalled();
  });

  it('shows an old answer at once and reads it again once, after the response', async () => {
    const load = vi.fn(async () => 'old');
    await savedOrLoad(ref, load, source);
    await wait(25 * HOUR);
    load.mockResolvedValue('new');

    const runs: (() => Promise<void>)[] = [];
    const later = vi.fn((run: () => Promise<void>) => void runs.push(run));
    const shown = await savedOrLoad(ref, load, { ...source, later });
    expect(shown.answer.payload).toBe('old');
    expect(shown.info.refreshing).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);

    // A second person before the background read began.
    await savedOrLoad(ref, load, { ...source, later });
    await Promise.all(runs.map((run) => run()));
    expect(runs).toHaveLength(2);
    expect(load).toHaveBeenCalledTimes(2);

    const next = await savedOrLoad(ref, load, { ...source, later });
    expect(next.answer.payload).toBe('new');
    expect(next.info.refreshing).toBe(false);
    expect(later).toHaveBeenCalledTimes(2);
  });

  it('does not try a failed background read again on every open', async () => {
    const load = vi.fn(async () => 'old');
    await savedOrLoad(ref, load, source);
    await wait(25 * HOUR);
    load.mockRejectedValue(new Error('Meta is down.'));
    const later = vi.fn((run: () => Promise<void>) => void run());
    await savedOrLoad(ref, load, { ...source, later });
    await wait(0);

    const next = await savedOrLoad(ref, load, { ...source, later });
    expect(later).toHaveBeenCalledTimes(1);
    expect(next.info).toEqual({
      readAt: START.toISOString(),
      refreshing: false,
      notice: 'The last read from Meta failed. These are the saved numbers. Meta is down.',
    });
    await wait(6 * MINUTE);
    await savedOrLoad(ref, load, { ...source, later });
    expect(later).toHaveBeenCalledTimes(2);
  });

  it('reads old answers right away where there is no response to wait for', async () => {
    const load = vi.fn(async () => 'old');
    await savedOrLoad(ref, load, source);
    await wait(25 * HOUR);
    after.mockImplementation(() => {
      throw new Error('`after` was called outside a request scope.');
    });
    await expect(savedOrLoad(ref, load, source)).resolves.toMatchObject({
      answer: { payload: 'old' },
    });
    await wait(0);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('asks nothing on a second refresh within 5 minutes and says why', async () => {
    const load = vi.fn(async () => 'x');
    await savedOrLoad(ref, load, { ...source, fresh: true });
    await wait(2 * MINUTE);
    const again = await savedOrLoad(ref, load, { ...source, fresh: true });
    expect(load).toHaveBeenCalledTimes(1);
    expect(again.info.notice).toBe(
      'These are the newest numbers. Meta can be asked again in 3 minutes.'
    );
    await wait(3 * MINUTE);
    const third = await savedOrLoad(ref, load, { ...source, fresh: true });
    expect(load).toHaveBeenCalledTimes(2);
    expect(third.info).toMatchObject({ notice: null, refreshing: false });
  });

  it('says both that a refresh failed and when the next one can run', async () => {
    const load = vi.fn(async () => 'x');
    await savedOrLoad(ref, load, source);
    await wait(HOUR);
    load.mockRejectedValue(new Error('Meta is down.'));
    const failed = await savedOrLoad(ref, load, { ...source, fresh: true });
    expect(failed.answer.payload).toBe('x');
    expect(failed.info.notice).toBe(
      'The last read from Meta failed. These are the saved numbers. Meta is down.'
    );
    await wait(MINUTE);
    const again = await savedOrLoad(ref, load, { ...source, fresh: true });
    expect(load).toHaveBeenCalledTimes(2);
    expect(again.info.notice).toBe(
      'The last read from Meta failed. These are the saved numbers. Meta is down. Meta can be asked again in 4 minutes.'
    );
  });

  it('two people at once: one read, the second is told to look again', async () => {
    const { load, answer } = slow<string>();
    const one = savedOrLoad(ref, load, source);
    await wait(0);
    await expect(savedOrLoad(ref, load, source)).rejects.toMatchObject({
      status: 429,
      message: 'Meta is being asked right now. Look again in a minute.',
    });
    answer('x');
    await expect(one).resolves.toMatchObject({ answer: { payload: 'x' } });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('does not read again when the first answer was saved just before its own turn', async () => {
    const load = vi.fn(async () => 'x');
    const findUnique = vi.spyOn(table, 'findUnique').mockResolvedValueOnce(null);
    await refreshSaved(ref, async () => 'first');
    findUnique.mockResolvedValueOnce(null);
    const result = await savedOrLoad(ref, load, source);
    expect(load).not.toHaveBeenCalled();
    expect(result.answer.payload).toBe('first');
    expect(result.info.notice).toBeNull();
  });

  it('a refresh while somebody else reads keeps the page and says it is being read', async () => {
    await savedOrLoad(ref, async () => 'old', source);
    await wait(HOUR);
    const { load, answer } = slow<string>();
    const one = savedOrLoad(ref, load, { ...source, fresh: true });
    await wait(0);
    const two = await savedOrLoad(ref, load, { ...source, fresh: true });
    expect(two.answer.payload).toBe('old');
    expect(two.info).toMatchObject({ refreshing: true, notice: null });
    answer('new');
    expect((await one).answer.payload).toBe('new');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('gives the error of the API only when nothing is saved, and tries again after 5 minutes', async () => {
    const error = new Error('No permission.');
    const load = vi.fn(async () => Promise.reject(error));
    await expect(savedOrLoad(ref, load, source)).rejects.toBe(error);
    await wait(4 * MINUTE);
    for (const fresh of [false, true]) {
      await expect(savedOrLoad(ref, load, { ...source, fresh })).rejects.toMatchObject({
        status: 502,
        message: 'No permission.',
      });
    }
    expect(load).toHaveBeenCalledTimes(1);
    // Somebody signed in again: that may have been the reason.
    const signedInAt = new Date();
    await expect(savedOrLoad(ref, load, { ...source, signedInAt })).rejects.toBe(error);
    expect(load).toHaveBeenCalledTimes(2);
    await wait(5 * MINUTE);
    await expect(savedOrLoad(ref, load, source)).rejects.toBe(error);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('asks again right after a short limit, and for an answer that was only too large', async () => {
    const load = vi.fn(async () => 'x');
    load.mockRejectedValueOnce(new WaitUntilError('Limit.', new Date(+START + MINUTE)));
    await expect(savedOrLoad(ref, load, source)).rejects.toMatchObject({ status: 429 });
    await wait(MINUTE);
    expect((await savedOrLoad(ref, load, source)).answer.payload).toBe('x');

    const large = vi.fn(async () => 'é'.repeat(500_001));
    const report = { ...ref, kind: 'report' };
    await savedOrLoad(report, large, source);
    await savedOrLoad(report, large, source);
    expect(large).toHaveBeenCalledTimes(2);
  });

  it('asks nothing until the limit of the API is over', async () => {
    const load = vi.fn(async () => 'x');
    load.mockImplementationOnce(async () => {
      throw new WaitUntilError('Limit.', new Date(+START + 12 * MINUTE));
    });
    await expect(savedOrLoad(ref, load, source)).rejects.toMatchObject({
      status: 429,
      message: 'The limit of Meta is reached. It can be asked again in 12 minutes.',
    });
    await wait(11 * MINUTE);
    await expect(savedOrLoad(ref, load, { ...source, fresh: true })).rejects.toMatchObject({
      message: 'The limit of Meta is reached. It can be asked again in 1 minute.',
    });
    expect(load).toHaveBeenCalledTimes(1);
    await wait(MINUTE);
    const page = await savedOrLoad(ref, load, source);
    expect(page.info.notice).toBeNull();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('speaks of hours when the wait is long', async () => {
    const until = new Date(+START + 4.5 * HOUR);
    const load = () => Promise.reject(new WaitUntilError('Limit.', until));
    await expect(savedOrLoad(ref, load, { source: 'Google' })).rejects.toMatchObject({
      message: 'The limit of Google is reached. It can be asked again in 5 hours.',
    });
  });

  it('keeps showing saved numbers during a limit', async () => {
    const load = vi.fn(async () => 'x');
    await savedOrLoad(ref, load, source);
    await wait(HOUR);
    load.mockRejectedValueOnce(new WaitUntilError('Limit.', new Date(+START + HOUR + 1)));
    load.mockRejectedValueOnce(new WaitUntilError('Limit.', new Date(+START + 3 * HOUR)));
    await savedOrLoad(ref, load, { ...source, fresh: true });
    await wait(HOUR);
    const page = await savedOrLoad(ref, load, { ...source, fresh: true });
    expect(page.answer.payload).toBe('x');
    expect(page.info.notice).toBe(
      'The limit of Meta is reached. It can be asked again in 60 minutes. These are the saved numbers.'
    );
  });

  it('shows an answer above the size limit but does not save it', async () => {
    const big = 'é'.repeat(500_001);
    const load = vi.fn(async () => big);
    const page = await savedOrLoad(ref, load, source);
    expect(page.answer.payload).toBe(big);
    expect(page.info.notice).toBeNull();
    expect(rows[0]).toMatchObject({ payload: null, readAt: null, lockedUntil: null });

    rows[0]!.payload = 'small';
    rows[0]!.readAt = START;
    await wait(MINUTE);
    const next = await savedOrLoad(ref, load, source);
    expect(next.info.notice).toBe(
      'The new answer of Meta is too large to save. These are older numbers.'
    );
  });
});

describe('refreshSaved', () => {
  it('keeps the saved answer when the read fails', async () => {
    await refreshSaved(ref, async () => ({ a: 1 }));
    await wait(HOUR);
    const load = vi.fn(async (saved: { a: number } | null) => {
      expect(saved).toEqual({ a: 1 });
      throw new Error('Down.');
    });
    const result = await refreshSaved(ref, load);
    expect(result).toMatchObject({
      ran: true,
      skipped: null,
      error: new Error('Down.'),
      answer: { payload: { a: 1 }, readAt: START, error: 'Down.', busy: false },
    });
    expect(result.answer.attemptAt).toEqual(new Date(+START + HOUR));
    await refreshSaved(ref, async () => ({ a: 2 }));
    expect(await readSaved(ref)).toMatchObject({ payload: { a: 2 }, error: null });
  });

  it('one read at a time, and the time of the answer is the start of the read', async () => {
    const { load, answer } = slow<string>();
    const one = refreshSaved(ref, load);
    await wait(MINUTE);
    const two = await refreshSaved(ref, load);
    expect(two).toMatchObject({ ran: false, skipped: 'busy', answer: { busy: true } });
    answer('x');
    expect((await one).answer).toMatchObject({ payload: 'x', readAt: START, busy: false });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('a read that lost its lock does not overwrite or unlock the newer one', async () => {
    const first = slow<string>();
    const second = slow<string>();
    const one = refreshSaved(ref, first.load);
    await wait(LOCK_MS);
    const two = refreshSaved(ref, second.load);
    await wait(0);

    first.answer('late');
    const late = await one;
    expect(late.answer).toMatchObject({ payload: 'late', busy: true });
    expect(rows[0]).toMatchObject({ payload: null, lastError: null });
    expect(rows[0]!.lockedUntil).toEqual(new Date(+START + 2 * LOCK_MS));

    second.answer('newer');
    expect((await two).answer).toMatchObject({ payload: 'newer', busy: false });
  });

  it('the late failure of a lost read leaves no reason behind', async () => {
    const first = slow<string>();
    const one = refreshSaved(ref, first.load);
    await wait(LOCK_MS);
    await refreshSaved(ref, async () => 'newer');
    first.fail(new Error('Too late.'));
    const late = await one;
    expect(late.answer).toMatchObject({ payload: 'newer', error: null });
    expect(late.error).toEqual(new Error('Too late.'));
  });

  it('a read whose worker died is free again when its lock is over', async () => {
    void refreshSaved(ref, slow().load, { lockMs: MINUTE });
    await wait(MINUTE - 1);
    expect((await refreshSaved(ref, async () => 'x')).skipped).toBe('busy');
    await wait(1);
    expect((await refreshSaved(ref, async () => 'x')).answer.payload).toBe('x');
  });

  it('a read of a worker that stops leaves its lock free and no error', async () => {
    await refreshSaved(ref, async () => 'old');
    await wait(HOUR);
    const load = async () => {
      goOnOrStop();
      return 'new';
    };
    setStopping(true);
    const stopped = await refreshSaved(ref, load);
    setStopping(false);
    expect(stopped).toMatchObject({ ran: true, error: expect.any(StoppedError) });
    expect(stopped.answer).toMatchObject({
      payload: 'old',
      readAt: START,
      error: null,
      busy: false,
    });
    expect((await refreshSaved(ref, load, { minGapMs: HOUR })).answer.payload).toBe('new');
  });

  it('does not bring back an account that was disconnected during the read', async () => {
    const { load, answer } = slow<string>();
    const one = refreshSaved(ref, load);
    await wait(0);
    await forgetSaved('meta_ads', ['acc']);
    answer('x');
    expect(await one).toMatchObject({ error: null, answer: { payload: 'x' } });
    expect(rows).toHaveLength(0);
  });

  it.each([null, undefined])('an answer of %s is a failure, not "never read"', async (value) => {
    await refreshSaved<unknown>(ref, async () => 'x');
    const result = await refreshSaved<unknown>(ref, async () => value);
    expect(result.answer).toMatchObject({ payload: 'x', error: 'The answer was empty.' });
  });

  it('gives the answer as it comes back from the database', async () => {
    const day = new Date('2026-12-01T00:00:00.000Z');
    const load = async () => ({ day, none: undefined }) as unknown;
    const { answer } = await refreshSaved(ref, load);
    expect(answer.payload).toEqual({ day: day.toISOString() });
  });

  it('never keeps a token or the text of a fault in our code', async () => {
    const read = async (error: Error) =>
      (await refreshSaved(ref, () => Promise.reject(error))).answer.error;
    const secret = `EAAB${'x'.repeat(40)}`;
    expect(await read(new Error(`Malformed access token ${secret}`))).toBe(
      'Malformed access token …'
    );
    expect(await read(new Error('GET /act_1?access_token=abc123&fields=name failed'))).toBe(
      'GET /act_1?access_token=…&fields=name failed'
    );
    expect(await read(new Error('Authorization: Bearer ya29.a0Af_x-y refused'))).not.toContain(
      'a0Af'
    );
    expect(await read(new TypeError("Cannot read properties of undefined (reading 'id')"))).toBe(
      'The read failed.'
    );
    const database = Object.assign(new Error('Invalid `prisma.adEntity.update()` invocation'), {
      name: 'PrismaClientKnownRequestError',
    });
    expect(await read(database)).toBe('The read failed.');
    expect(await read(new Error('y'.repeat(900)))).toHaveLength(500);
  });

  it('waits only for its own account, thing and key', async () => {
    await refreshSaved(ref, async () => 'a');
    for (const other of [
      { ...ref, accountId: 'acc2' },
      { ...ref, kind: 'catalogs' },
      { ...ref, key: 'last_7d' },
      { ...ref, provider: 'google_ads' as const },
    ]) {
      const result = await refreshSaved(other, async () => 'b', { minGapMs: HOUR });
      expect(result.ran).toBe(true);
    }
    expect(await readSaved(ref)).toMatchObject({ payload: 'a' });
    expect(rows).toHaveLength(5);
  });
});

describe('savedInfo, forgetSaved and purgeSaved', () => {
  it('puts the extra line after its own', async () => {
    const { answer } = await refreshSaved(ref, async () => 'x');
    expect(savedInfo(answer, 'Google', { extra: 'Saved from 1 Dec.' }).notice).toBe(
      'Saved from 1 Dec.'
    );
    expect(savedInfo(answer, 'Google', { skipped: 'cooldown', extra: 'More.' }).notice).toBe(
      'These are the newest numbers. Google can be asked again in 5 minutes. More.'
    );
    // Shown next to rows of an older version: no answer of its own was ever saved.
    const { answer: failed } = await refreshSaved({ ...ref, kind: 'sync' }, () =>
      Promise.reject(new Error('Meta is down.'))
    );
    expect(savedInfo(failed, 'Meta').notice).toBe(
      'The last read from Meta failed. These are the saved numbers. Meta is down.'
    );
    const never = await readSaved({ ...ref, kind: 'none' });
    expect(savedInfo(never, 'Google')).toEqual({ readAt: null, refreshing: false, notice: null });
  });

  it('deletes what nobody opened for 30 days, and keeps what says how far the sync is', async () => {
    const day = 24 * HOUR;
    await refreshSaved({ ...ref, kind: 'sync', key: 'numbers' }, async () => ({ from: null }));
    await savedOrLoad(ref, async () => 'opened once', source);
    await savedOrLoad({ ...ref, kind: 'report' }, async () => 'opened again', source);
    await refreshSaved({ ...ref, kind: 'period' }, async () => 'never opened');
    await wait(10 * day);
    await readSaved({ ...ref, kind: 'report' }, { opened: true });
    await wait(21 * day);
    expect(await purgeSaved()).toBe(2);
    expect(rows.map((row) => row.kind)).toEqual(['sync', 'report']);
  });

  it('forgets only the accounts it is given', async () => {
    await refreshSaved(ref, async () => 'a');
    await refreshSaved({ ...ref, accountId: 'other' }, async () => 'b');
    await forgetSaved('meta_ads', []);
    await forgetSaved('google_ads', ['acc']);
    expect(rows).toHaveLength(2);
    await forgetSaved('meta_ads', ['acc']);
    expect(rows.map((row) => row.accountId)).toEqual(['other']);
  });
});
