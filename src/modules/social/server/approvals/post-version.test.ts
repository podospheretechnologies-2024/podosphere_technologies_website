import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { postVersion, type VersionRow } from './post-version';

const row = (id: string, content: string, extra: Partial<VersionRow> = {}): VersionRow => ({
  id,
  parentPostId: null,
  integrationId: 'ig',
  publishDate: new Date('2027-01-05T05:30:00Z'),
  content,
  firstComment: null,
  media: [],
  ...extra,
});
const thread = (prefix: string, texts: string[]) =>
  texts.map((text, index) =>
    row(`${prefix}${index}`, text, { parentPostId: index ? `${prefix}${index - 1}` : null })
  );

describe('postVersion', () => {
  it('does not depend on row ids or the order the database gives', () => {
    const first = thread('a', ['One', 'Two', 'Three']);
    expect(postVersion(thread('b', ['One', 'Two', 'Three']).reverse())).toBe(postVersion(first));
  });

  it('changes when the parts of a thread swap or a channel is added', () => {
    const version = postVersion(thread('a', ['One', 'Two', 'Three']));
    expect(postVersion(thread('a', ['One', 'Three', 'Two']))).not.toBe(version);
    expect(
      postVersion([
        ...thread('a', ['One', 'Two', 'Three']),
        row('x', 'One', { integrationId: 'fb' }),
      ])
    ).not.toBe(version);
  });

  it('changes with a channel option, but not with other settings of the post', () => {
    const version = postVersion([row('a', 'One')]);
    const withSettings = (settings: object) => postVersion([row('a', 'One', { settings })]);
    expect(withSettings({})).toBe(version);
    expect(withSettings({ clientNotes: [{ text: 'x' }], options: {} })).toBe(version);
    const titled = withSettings({ options: { youtube: { title: 'T' } } });
    expect(titled).not.toBe(version);
    expect(withSettings({ options: { youtube: { title: 'U' } } })).not.toBe(titled);
  });
});
