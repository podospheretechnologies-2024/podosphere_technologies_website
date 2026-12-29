import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const jobs = vi.hoisted(() => ({ completed: [] as object[], failed: [] as object[] }));
vi.mock('server-only', () => ({}));
vi.mock('bullmq', () => ({
  Queue: class {
    getJobs = async ([state]: ['completed' | 'failed']) => jobs[state];
  },
  Worker: class {},
}));
vi.mock('@/shared/lib/queue', () => ({ createQueueConnection: () => ({}) }));

import { getFilesBackupState } from './files-backup.queue';
import { copyUploads } from './files-backup.worker';

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), 'files-backup-'));
  jobs.completed = [];
  jobs.failed = [];
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

function script(text: string) {
  const file = path.join(folder, 'run.sh');
  writeFileSync(file, text);
  return file;
}

it('answers with the last line of the script, or with why it stopped', async () => {
  await expect(copyUploads(script('echo first; echo "OK: 2 files"'))).resolves.toBe('OK: 2 files');
  await expect(copyUploads(script('echo "Not enough disk: 1 MB" >&2; exit 1'))).rejects.toThrow(
    /^Not enough disk: 1 MB$/
  );
});

it('tells the admin about the last copy, and about a failure only while no copy came after it', async () => {
  await expect(getFilesBackupState()).resolves.toEqual({ lastCopy: null, problem: null });

  jobs.completed = [{ finishedOn: 2000, returnvalue: 'OK' }];
  jobs.failed = [{ finishedOn: 1000, failedReason: 'Not enough disk' }];
  await expect(getFilesBackupState()).resolves.toEqual({
    lastCopy: { at: new Date(2000), text: 'OK' },
    problem: null,
  });

  jobs.failed = [{ finishedOn: 3000, failedReason: 'Not enough disk' }];
  expect((await getFilesBackupState()).problem).toBe('Not enough disk');
});
