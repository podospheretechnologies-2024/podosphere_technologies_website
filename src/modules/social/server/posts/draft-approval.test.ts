import { describe, expect, it } from 'vitest';
import { stepAfterDraftEdit, type DraftThread } from './draft-approval';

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
