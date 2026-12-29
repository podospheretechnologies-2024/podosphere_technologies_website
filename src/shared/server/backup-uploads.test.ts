import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

let folder: string;
const at = (...parts: string[]) => path.join(folder, ...parts);
const days = () => readdirSync(at('copies')).filter((name) => name !== '.lock');

beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), 'uploads-backup-'));
  mkdirSync(at('app/scripts'), { recursive: true });
  mkdirSync(at('app/uploads/.private'), { recursive: true });
  copyFileSync('scripts/backup-uploads.sh', at('app/scripts/backup-uploads.sh'));
  writeFileSync(at('app/uploads/reel.mp4'), 'reel');
  writeFileSync(at('app/uploads/.private/client plan.pdf'), 'plan');
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

function backup(args: string[] = [], env: Record<string, string> = {}) {
  return spawnSync('bash', [at('app/scripts/backup-uploads.sh'), ...args], {
    encoding: 'utf8',
    env: { ...process.env, BACKUP_DIR: at('copies'), MIN_FREE_MB: '1', ...env },
  });
}

it('copies every file, the private ones too, for this user only', () => {
  expect(backup().status).toBe(0);
  const [day] = days();
  expect(readFileSync(at('copies', day!, 'reel.mp4'), 'utf8')).toBe('reel');
  expect(readFileSync(at('copies', day!, '.private/client plan.pdf'), 'utf8')).toBe('plan');
  expect(statSync(at('copies')).mode & 0o077).toBe(0);
});

it('leaves out the videos of reels, which people are told are deleted soon', () => {
  mkdirSync(at('app/uploads/.private/reels/2026/12'), { recursive: true });
  writeFileSync(at('app/uploads/.private/reels/2026/12/other.mp4'), 'other');
  expect(backup().status).toBe(0);
  const [day] = days();
  expect(existsSync(at('copies', day!, '.private/reels'))).toBe(false);
  expect(existsSync(at('copies', day!, '.private/client plan.pdf'))).toBe(true);
});

it('keeps yesterday whole and stores an unchanged file once', () => {
  backup();
  renameSync(at('copies', days()[0]!), at('copies/2026-12-01'));
  rmSync(at('app/uploads/reel.mp4'));
  writeFileSync(at('app/uploads/new.jpg'), 'new');
  expect(backup().status).toBe(0);

  const today = days().find((day) => day !== '2026-12-01')!;
  expect(existsSync(at('copies/2026-12-01/reel.mp4'))).toBe(true);
  expect(existsSync(at('copies', today, 'reel.mp4'))).toBe(false);
  expect(existsSync(at('copies', today, 'new.jpg'))).toBe(true);
  expect(statSync(at('copies', today, '.private/client plan.pdf')).ino).toBe(
    statSync(at('copies/2026-12-01/.private/client plan.pdf')).ino
  );
});

it('lets go of the copies older than KEEP_DAYS and of nothing else', () => {
  for (const name of ['2026-12-01', '2026-12-02', 'notes']) {
    mkdirSync(at('copies', name), { recursive: true });
  }
  expect(backup([], { KEEP_DAYS: '2' }).status).toBe(0);
  expect(days()).toHaveLength(3);
  expect(days()).toEqual(expect.arrayContaining(['2026-12-02', 'notes']));
});

it('makes no copy when the disk would get too full, and none for --size', () => {
  const full = backup([], { MIN_FREE_MB: '999999999' });
  expect(full.status).toBe(1);
  expect(full.stderr).toContain('Not enough disk');
  expect(days()).toEqual([]);

  rmSync(at('copies'), { recursive: true });
  expect(backup(['--size']).stdout).toContain('Last copy: none');
  expect(existsSync(at('copies'))).toBe(false);
});

it('never touches the uploads', () => {
  expect(backup([], { BACKUP_DIR: at('app/uploads/copies') }).status).toBe(1);
  backup();
  expect(readdirSync(at('app/uploads')).sort()).toEqual(['.private', 'reel.mp4']);
});

it('starts anew after a run that was cut off, and leaves a finished copy alone', () => {
  mkdirSync(at('copies/.unfinished'), { recursive: true });
  writeFileSync(at('copies/.unfinished/reel.mp4'), 're');
  expect(backup().status).toBe(0);
  const [day] = days();
  expect(days()).toHaveLength(1);
  expect(readFileSync(at('copies', day!, 'reel.mp4'), 'utf8')).toBe('reel');

  rmSync(at('app/uploads/reel.mp4'));
  expect(backup().stdout).toContain('was made before');
  expect(existsSync(at('copies', day!, 'reel.mp4'))).toBe(true);
});

it('keeps the copies when the uploads folder is suddenly empty', () => {
  mkdirSync(at('copies/2026-12-01'), { recursive: true });
  writeFileSync(at('copies/2026-12-01/reel.mp4'), 'reel');
  rmSync(at('app/uploads/reel.mp4'));
  rmSync(at('app/uploads/.private'), { recursive: true });
  const empty = backup();
  expect(empty.status).toBe(1);
  expect(empty.stderr).toContain('is empty');
  expect(days()).toEqual(['2026-12-01']);
});
