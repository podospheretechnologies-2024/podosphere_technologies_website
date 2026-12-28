import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  CONTENT_MANAGER_PERMISSIONS,
  DEFAULT_MEMBER_PERMISSIONS,
  isContentManager,
  type ClientPermissionId,
} from '../config/client-permissions';
import { ClientAccessEditor } from './client-access-editor';

describe('"Content manager" preset', () => {
  it('is the content job and nothing else, and not the default', () => {
    expect([...CONTENT_MANAGER_PERMISSIONS].sort()).toEqual(
      ['approve', 'draft', 'inbox', 'publish', 'view'].sort()
    );
    expect(DEFAULT_MEMBER_PERMISSIONS).not.toContain('publish');
    expect(DEFAULT_MEMBER_PERMISSIONS).not.toContain('approve');
    expect(isContentManager([...CONTENT_MANAGER_PERMISSIONS, 'ads_view'])).toBe(false);
  });

  it.each([
    [CONTENT_MANAGER_PERMISSIONS, 'true'],
    [DEFAULT_MEMBER_PERMISSIONS, 'false'],
  ])('shows if a client has it: %s', (permissions: ClientPermissionId[], pressed) => {
    const html = renderToStaticMarkup(
      createElement(ClientAccessEditor, {
        clients: [{ id: 'a', name: 'Aroma' }],
        value: [{ customerId: 'a', permissions }],
        onChange: () => {},
      })
    );
    expect(html).toMatch(new RegExp(`aria-pressed="${pressed}"[^>]*>Content manager<`));
    expect(html).toContain('No leads, reports or ads.');
  });
});
