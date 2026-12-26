import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * What the browser loaded (private chats, team notes) stays in memory across `router` navigation,
 * so every place where another person takes over the tab has to load a full page.
 */
const PLACES = [
  'modules/auth/components/auth-form.tsx',
  'modules/auth/components/user-menu.tsx',
  'modules/admin/components/impersonate-owner-button.tsx',
  'modules/admin/components/impersonation-banner.tsx',
  'modules/social/components/shell/social-shell.tsx',
  'modules/social/components/shell/portal-shell.tsx',
];

describe('another person in the same tab', () => {
  it.each(PLACES)('%s loads a full page', (file) => {
    const code = readFileSync(path.resolve(__dirname, '../..', file), 'utf8');
    expect(code).toMatch(/window\.location\.(replace|assign)\(/);
    expect(code).not.toMatch(/\brouter\.(push|replace|refresh)\(/);
  });
});
