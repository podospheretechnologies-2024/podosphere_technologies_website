import { describe, expect, it } from 'vitest';
import { contentKey, stepAfterDraftEdit, type DraftThread } from './draft-approval';

const thread = (content: string, mediaIds: string[] = []): DraftThread => ({
  integrationId: 'ig',
  firstComment: null,
  values: [{ content, media: mediaIds.map((id) => ({ id })) }],
});

describe('stepAfterDraftEdit', () => {
  it('keeps the client review when only the date or tags changed', () => {
    expect(stepAfterDraftEdit('CLIENT', [thread('Sale', ['m1'])], [thread('Sale ', ['m1'])])).toBe(
      'CLIENT'
    );
  });

  it('goes back to internal review when the client would see something else', () => {
    expect(stepAfterDraftEdit('CLIENT', [thread('Sale')], [thread('Big sale')])).toBe('INTERNAL');
    expect(stepAfterDraftEdit('CLIENT', [thread('Sale')], [thread('Sale', ['m1'])])).toBe(
      'INTERNAL'
    );
  });

  it('counts another format or order as a new version, but not what a carousel ignores', () => {
    const media = (...files: DraftThread['values'][0]['media']): DraftThread[] => [
      { ...thread('Sale'), values: [{ content: 'Sale', media: files }] },
    ];
    const story = { id: 'm1', type: 'image', format: 'story' as const };
    const picture = { id: 'm1', type: 'image', format: 'post' as const };
    const second = { id: 'm2', type: 'image', format: 'post' as const };
    expect(stepAfterDraftEdit('CLIENT', media(picture), media(story))).toBe('INTERNAL');
    expect(stepAfterDraftEdit('CLIENT', media(picture, second), media(second, picture))).toBe(
      'INTERNAL'
    );
    expect(stepAfterDraftEdit('CLIENT', media(story, second), media(picture, second))).toBe(
      'CLIENT'
    );
    // Posts from before the format was kept.
    expect(stepAfterDraftEdit('CLIENT', media({ id: 'm1' }), media(picture))).toBe('CLIENT');
  });

  it('keeps internal review and leaves plain drafts alone', () => {
    expect(stepAfterDraftEdit('INTERNAL', [thread('a')], [thread('b')])).toBe('INTERNAL');
    expect(stepAfterDraftEdit(null, [thread('a')], [thread('b')])).toBeNull();
    expect(stepAfterDraftEdit('REJECTED', [thread('a')], [thread('b')])).toBeNull();
  });
});

describe('contentKey with channel options', () => {
  it('has no place for options in a post without any, so old approvals still count', () => {
    const stored = '[["ig",null,[["Sale",[["m1","post"]]]]]]';
    const plain = thread('Sale', ['m1']);
    expect(contentKey([plain])).toBe(stored);
    for (const options of [undefined, null, {}, { youtube: {} }, { youtube: { title: ' ' } }]) {
      expect(contentKey([{ ...plain, options }])).toBe(stored);
    }
  });

  it('changes with a YouTube title or a link, and sends the draft back to review', () => {
    const before = [{ ...thread('Sale'), options: { youtube: { title: 'Old title' } } }];
    const after = [{ ...thread('Sale'), options: { youtube: { title: 'New title' } } }];
    expect(contentKey(after)).not.toBe(contentKey(before));
    expect(contentKey(before)).not.toBe(contentKey([thread('Sale')]));
    expect(stepAfterDraftEdit('CLIENT', before, after)).toBe('INTERNAL');
    const pin = (link: string) => [{ ...thread('Sale'), options: { pinterest: { link } } }];
    expect(stepAfterDraftEdit('CLIENT', pin('https://a.in/1'), pin('https://a.in/2'))).toBe(
      'INTERNAL'
    );
  });

  it('does not depend on the order of the fields, nor on the name of the same board', () => {
    const key = (pinterest: object) => contentKey([{ ...thread('Sale'), options: { pinterest } }]);
    // MySQL gives the keys of a JSON column back in its own order.
    expect(key({ title: 'T', boardId: 'b' })).toBe(key({ boardId: 'b', title: 'T' }));
    expect(key({ boardId: 'b', boardName: 'Old' })).toBe(key({ boardId: 'b', boardName: 'New' }));
    expect(key({ boardId: 'b' })).not.toBe(key({ boardId: 'c' }));
  });
});

describe('an alt text', () => {
  const described = (alt?: string | null): DraftThread[] => [
    { ...thread('Sale'), values: [{ content: 'Sale', media: [{ id: 'm1', alt }] }] },
  ];

  it('is a new version when it changes, like the caption', () => {
    expect(stepAfterDraftEdit('CLIENT', described('A vase'), described('A lamp'))).toBe('INTERNAL');
    expect(stepAfterDraftEdit('CLIENT', described('A vase'), described(null))).toBe('INTERNAL');
    expect(stepAfterDraftEdit('CLIENT', described(null), described('A vase'))).toBe('INTERNAL');
  });

  it('keeps what was agreed when it is the same, or was never there', () => {
    expect(stepAfterDraftEdit('CLIENT', described('A vase'), described(' A vase '))).toBe('CLIENT');
    expect(contentKey(described())).toBe(contentKey(described('')));
    expect(contentKey(described(null))).toBe(contentKey([thread('Sale', ['m1'])]));
  });
});
