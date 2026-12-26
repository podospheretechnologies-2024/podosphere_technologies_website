import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), 'deploy-'));
  for (const dir of ['bin', '.next', 'deploy/standalone/.next']) {
    mkdirSync(path.join(folder, dir), { recursive: true });
  }
  writeFileSync(path.join(folder, '.next/BUILD_ID'), 'old');
  writeFileSync(path.join(folder, 'deploy/standalone/.next/BUILD_ID'), 'new');
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

/** Runs the script in a temporary folder; every program it calls only writes its name down. */
function deploy(migrationExit: number) {
  const calls = path.join(folder, 'calls');
  for (const name of ['git', 'pnpm', 'node', 'pm2', 'curl', 'sleep']) {
    writeFileSync(
      path.join(folder, 'bin', name),
      `#!/bin/bash\necho "${name} $*" >> "${calls}"\n[ "$1" != db:deploy ] || exit ${migrationExit}\n`,
      { mode: 0o755 }
    );
  }
  const script = readFileSync('scripts/server-pull-restart.sh', 'utf8').replace(
    '/var/www/podo-social',
    `"${folder}"`
  );
  const { status, stdout } = spawnSync('bash', ['-c', script], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${folder}/bin:${process.env.PATH}` },
  });
  return {
    status,
    stdout,
    calls: readFileSync(calls, 'utf8'),
    build: readFileSync(path.join(folder, '.next/BUILD_ID'), 'utf8'),
  };
}

it.skipIf(process.platform === 'win32')('a failed migration leaves the old version alone', () => {
  const run = deploy(1);
  expect(run.status).toBe(1);
  expect(run.stdout).toContain('DEPLOY STOPPED');
  expect(run.build).toBe('old');
  expect(run.calls).toContain('git reset --keep');
  expect(run.calls).not.toContain('pm2');
});

it.skipIf(process.platform === 'win32')('a good migration takes the new version live', () => {
  const run = deploy(0);
  expect(run.status).toBe(0);
  expect(run.build).toBe('new');
  expect(run.calls).toContain('pm2 start');
});
