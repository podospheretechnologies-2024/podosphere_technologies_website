import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * The team's private notes and chats must never reach a client or an API key. The tests of the
 * team chat check the answers; this one checks that the code cannot even get at the tables.
 */

const SRC = path.resolve(__dirname, '../../../..');
/** Everything a client or an API key can call. */
const ENTRY_FOLDERS = [
  'app/(portal)',
  'app/(approver)',
  'app/api/portal',
  'app/api/approver',
  'app/api/v1',
  'modules/social/server/portal',
];
/** Shared by the agency and the portal, so it stays free of team notes as well. */
const CLIENT_CHAT = 'modules/social/server/client-chat';
const TEAM_FOLDER = 'modules/social/server/team-chat/';

const TEAM_WORDS =
  /team-chat|SocialTeam(Chat|Message)|TeamMessage|TeamChat|teamChats|teamMessages|social_team_/i;
const TEAM_TABLES =
  /\bsocialTeam(Chat|ChatMember|Message)\b|\bteamChats\b|\bteamMessages\b|social_team_/;

function filesIn(folder: string): string[] {
  return readdirSync(path.join(SRC, folder), { recursive: true, encoding: 'utf8' })
    .map((file) => path.posix.join(folder, file.split(path.sep).join('/')))
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file));
}

const read = (file: string) => readFileSync(path.join(SRC, file), 'utf8');

function resolveImport(from: string, target: string): string | null {
  const base = target.startsWith('@/')
    ? target.slice(2)
    : target.startsWith('.')
      ? path.posix.join(path.posix.dirname(from), target)
      : null;
  if (!base) return null;
  const file = ['', '.ts', '.tsx', '/index.ts', '/index.tsx']
    .map((ending) => base + ending)
    .find((entry) => existsSync(path.join(SRC, entry)) && statSync(path.join(SRC, entry)).isFile());
  return file && /\.tsx?$/.test(file) ? file : null;
}

/** These files and everything they import, directly or through other files. */
function reachable(entries: string[]): Set<string> {
  const seen = new Set(entries);
  for (const file of seen) {
    for (const match of read(file).matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      const next = resolveImport(file, match[1]!);
      if (next && !next.startsWith('generated/')) seen.add(next);
    }
  }
  return seen;
}

describe('team notes stay out of the client portal and the API', () => {
  const entries = ENTRY_FOLDERS.flatMap(filesIn);

  it('looks at real files', () => {
    for (const folder of ENTRY_FOLDERS) expect(filesIn(folder).length).toBeGreaterThan(0);
    expect(reachable(entries)).toContain(`${CLIENT_CHAT}/client-chat.service.ts`);
    expect(reachable(['app/api/social/client-chat/[clientId]/route.ts'])).toContain(
      `${TEAM_FOLDER}team-notes.service.ts`
    );
  });

  it('no portal, approver, API or client chat file names the team chat', () => {
    const files = [...entries, ...filesIn(CLIENT_CHAT)];
    expect(files.filter((file) => TEAM_WORDS.test(read(file)))).toEqual([]);
  });

  it('nothing they import reads the team tables', () => {
    const files = [...reachable(entries)];
    expect(files.filter((file) => file.startsWith(TEAM_FOLDER))).toEqual([]);
    expect(files.filter((file) => TEAM_TABLES.test(read(file)))).toEqual([]);
  });
});
