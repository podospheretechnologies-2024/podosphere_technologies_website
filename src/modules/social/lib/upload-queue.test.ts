import { describe, expect, it } from 'vitest';
import {
  emptyQueue,
  nextUploads,
  sendState,
  sentIds,
  totalProgress,
  uploadQueue,
  uploadResults,
  type UploadAction,
  type UploadQueue,
} from './upload-queue';

type Queue = UploadQueue<string>;

const file = (name: string, size = 3) =>
  new File(['x'.repeat(size)], name, { type: 'image/jpeg', lastModified: 1 });
const pick = (names: string[], problem: string | null = null) =>
  names.map((name) => ({ id: name, file: file(name), problem }));
const run = (queue: Queue, ...actions: UploadAction<string>[]) =>
  actions.reduce<Queue>(uploadQueue, queue);
const filled = (...names: string[]) =>
  run(emptyQueue(), { type: 'add', files: pick(names), max: 10 });
const status = (queue: Queue) =>
  Object.fromEntries(queue.entries.map((entry) => [entry.id, entry.status]));
const order = (queue: Queue) => queue.entries.map((entry) => entry.id).join('');

describe('adding files', () => {
  it('keeps the order of several picks', () => {
    const queue = run(filled('a', 'b'), { type: 'add', files: pick(['c']), max: 10 });
    expect(order(queue)).toBe('abc');
  });

  it('shows a refused file with its reason and lets the good ones go on', () => {
    const queue = run(emptyQueue(), {
      type: 'add',
      files: [...pick(['a']), ...pick(['bad'], 'No HEIC'), ...pick(['b'])],
      max: 2,
    });
    expect(status(queue)).toEqual({ a: 'waiting', bad: 'refused', b: 'waiting' });
    expect(queue.entries[1]!.problem).toBe('No HEIC');
    expect(queue.leftOut).toEqual([]);
    expect(nextUploads(queue.entries).map(({ id }) => id)).toEqual(['a', 'b']);
  });

  it('takes no more than fit and names the rest', () => {
    const queue = run(
      emptyQueue(),
      { type: 'add', files: pick(['a', 'b']), max: 3 },
      { type: 'add', files: pick(['c', 'd', 'e']), max: 3 }
    );
    expect(order(queue)).toBe('abc');
    expect(queue.leftOut).toEqual(['d', 'e']);
    const again = run(queue, { type: 'remove', ids: ['a'] });
    expect(again.leftOut).toEqual([]);
    expect(order(run(again, { type: 'add', files: pick(['d']), max: 3 }))).toBe('bcd');
  });

  it('notes a file that is there twice, but takes it', () => {
    const twice = [
      { id: '1', file: file('a'), problem: null },
      { id: '2', file: file('a'), problem: null },
      { id: '3', file: file('a', 9), problem: null },
    ];
    const queue = run(emptyQueue(), { type: 'add', files: twice, max: 10 });
    expect(queue.entries.map((entry) => entry.duplicate)).toEqual([false, true, false]);
  });
});

describe('uploading', () => {
  it('runs two at a time, in the order shown', () => {
    let queue = filled('a', 'b', 'c');
    expect(nextUploads(queue.entries).map(({ id }) => id)).toEqual(['a', 'b']);
    queue = run(queue, { type: 'started', id: 'a' }, { type: 'started', id: 'b' });
    expect(nextUploads(queue.entries)).toEqual([]);
    queue = run(queue, { type: 'done', id: 'b', result: 'B' });
    expect(nextUploads(queue.entries).map(({ id }) => id)).toEqual(['c']);
  });

  it('goes on after a file that failed, and tries that one again when asked', () => {
    let queue = run(
      filled('a', 'b', 'c'),
      { type: 'started', id: 'a' },
      { type: 'started', id: 'b' },
      { type: 'failed', id: 'a', problem: 'Cut off' }
    );
    expect(queue.entries[0]).toMatchObject({ status: 'failed', problem: 'Cut off' });
    expect(nextUploads(queue.entries).map(({ id }) => id)).toEqual(['c']);
    queue = run(queue, { type: 'retry', ids: ['a', 'b'] });
    expect(status(queue)).toEqual({ a: 'waiting', b: 'uploading', c: 'waiting' });
    expect(queue.entries[0]!.problem).toBeNull();
  });

  it('ignores answers that come after the file was stopped or taken out', () => {
    const stopped = run(
      filled('a', 'b'),
      { type: 'started', id: 'a' },
      { type: 'failed', id: 'a', problem: 'Stopped' },
      { type: 'progress', id: 'a', progress: 0.9 },
      { type: 'done', id: 'a', result: 'A' }
    );
    expect(stopped.entries[0]).toMatchObject({ status: 'failed', progress: 0, result: null });
    const removed = run(
      stopped,
      { type: 'remove', ids: ['a'] },
      { type: 'done', id: 'a', result: 'A' }
    );
    expect(order(removed)).toBe('b');
  });

  it('counts a large file for more in the total', () => {
    const queue = run(
      emptyQueue(),
      {
        type: 'add',
        files: [
          { id: 'small', file: file('small', 9), problem: null },
          { id: 'large', file: file('large', 89), problem: null },
          ...pick(['bad'], 'No'),
        ],
        max: 10,
      },
      { type: 'started', id: 'large' },
      { type: 'progress', id: 'large', progress: 0.5 }
    );
    expect(totalProgress(queue.entries)).toBeCloseTo(0.45);
    expect(totalProgress([])).toBe(0);
  });
});

describe('order and sending', () => {
  it('moves a file and stops at both ends', () => {
    const queue = filled('a', 'b', 'c');
    expect(order(run(queue, { type: 'move', id: 'a', to: 2 }))).toBe('bca');
    expect(order(run(queue, { type: 'move', id: 'c', to: 0 }))).toBe('cab');
    expect(order(run(queue, { type: 'move', id: 'a', to: -1 }))).toBe('abc');
    expect(order(run(queue, { type: 'move', id: 'c', to: 3 }))).toBe('abc');
    expect(order(run(queue, { type: 'move', id: 'x', to: 1 }))).toBe('abc');
  });

  it('gives the answers in the order shown, not in the order they came', () => {
    const queue = run(
      filled('a', 'b', 'c'),
      { type: 'started', id: 'a' },
      { type: 'started', id: 'b' },
      { type: 'started', id: 'c' },
      { type: 'done', id: 'c', result: 'C' },
      { type: 'done', id: 'a', result: 'A' },
      { type: 'move', id: 'c', to: 0 }
    );
    expect(uploadResults(queue.entries)).toEqual(['C', 'A']);
  });

  it('is ready only when every usable file is there', () => {
    expect(sendState(emptyQueue<string>().entries)).toBe('nothing');
    const refused = run(emptyQueue(), { type: 'add', files: pick(['x'], 'No'), max: 10 });
    expect(sendState(refused.entries)).toBe('nothing');
    let queue = run(refused, { type: 'add', files: pick(['a', 'b']), max: 10 });
    expect(sendState(queue.entries)).toBe('busy');
    queue = run(
      queue,
      { type: 'started', id: 'a' },
      { type: 'started', id: 'b' },
      { type: 'done', id: 'a', result: 'A' }
    );
    expect(sendState(queue.entries)).toBe('busy');
    const failed = run(queue, { type: 'failed', id: 'b', problem: 'x' });
    expect(sendState(failed.entries)).toBe('failed');
    expect(sendState(run(failed, { type: 'remove', ids: ['b'] }).entries)).toBe('ready');
    expect(sendState(run(queue, { type: 'done', id: 'b', result: 'B' }).entries)).toBe('ready');
  });
});

it('sends one after the other where a place asks for that', () => {
  const queue = filled('a', 'b', 'c');
  expect(nextUploads(queue.entries, 1).map(({ id }) => id)).toEqual(['a']);
  const running = run(queue, { type: 'started', id: 'a' });
  expect(nextUploads(running.entries, 1)).toEqual([]);
  const next = run(running, { type: 'done', id: 'a', result: 't' });
  expect(nextUploads(next.entries, 1).map(({ id }) => id)).toEqual(['b']);
});

describe('when only a part went out', () => {
  it('drops what was sent and keeps the rest uploaded, in order, with the refused ones', () => {
    const uploaded = run(
      run(filled('a', 'b', 'c'), { type: 'add', files: pick(['bad'], 'No HEIC'), max: 10 }),
      ...['a', 'b', 'c'].flatMap((id): UploadAction<string>[] => [
        { type: 'started', id },
        { type: 'done', id, result: `token-${id}` },
      ])
    );
    const queue = run(uploaded, {
      type: 'remove',
      ids: sentIds(uploaded.entries, ['token-b', 'token-c']),
    });
    expect(status(queue)).toEqual({ b: 'done', c: 'done', bad: 'refused' });
    expect(uploadResults(queue.entries)).toEqual(['token-b', 'token-c']);
    expect(nextUploads(queue.entries)).toEqual([]);
  });
});
