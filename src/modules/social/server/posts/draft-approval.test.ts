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

  it('keeps internal review and leaves plain drafts alone', () => {
    expect(stepAfterDraftEdit('INTERNAL', [thread('a')], [thread('b')])).toBe('INTERNAL');
    expect(stepAfterDraftEdit(null, [thread('a')], [thread('b')])).toBeNull();
    expect(stepAfterDraftEdit('REJECTED', [thread('a')], [thread('b')])).toBeNull();
  });
});
