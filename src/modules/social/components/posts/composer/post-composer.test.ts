import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PostGroup } from '../../../types/post';

const channel = {
  id: 'ig',
  name: 'Shop',
  picture: null,
  providerIdentifier: 'instagram',
  providerName: 'Instagram',
};
const saved: PostGroup = {
  group: 'g1',
  state: 'published',
  approvalStep: 'APPROVED',
  agreed: true,
  publishDate: '2026-12-01T05:00:00.000Z',
  tags: [],
  recurrence: null,
  clientNotes: [{ at: '2026-11-30T05:00:00.000Z', text: 'Looks good to me' }],
  posts: [
    {
      channel,
      firstComment: '#winter',
      values: [{ content: 'Winter sale starts today', media: [], delay: 0 }],
    },
  ],
};

const usePostGroup = vi.hoisted(() => vi.fn());
vi.mock('../../../hooks/use-posts', () => ({ usePostGroup, POSTS_API_ROUTE: '/posts' }));
vi.mock('../../../hooks/use-channels', () => ({
  useChannels: () => ({
    data: {
      channels: [{ ...channel, clientApproval: true, customer: { id: 'c', name: 'Client' } }],
      providers: [{ identifier: 'instagram', maxLength: 2200 }],
    },
  }),
}));
vi.mock('../../../hooks/use-settings', async (load) => ({
  ...(await load<object>()),
  useSignatures: () => ({ data: [] }),
}));
vi.mock('../../../hooks/use-client-rights', () => ({
  usePostRights: () => ({ canDraft: true, canPublish: true, canApprove: true }),
}));

vi.mock('../../../hooks/use-client-scope', async (load) => ({
  ...(await load<object>()),
  useClientScope: () => ({ clients: [{ id: 'c', name: 'Client' }], scopeKey: 'c' }),
}));

import { PostComposer } from './post-composer';

const composer = (props: { group: string | null; copyFrom?: string; initialFiles?: File[] }) =>
  renderToStaticMarkup(
    createElement(PostComposer, { open: true, onClose: () => {}, onSaved: () => {}, ...props })
  );

beforeEach(() => {
  usePostGroup.mockImplementation((group: string | null) => ({ data: group ? saved : undefined }));
});

describe('PostComposer', () => {
  it('opens a copy as a new post that has to be approved again', () => {
    const out = composer({ group: null, copyFrom: 'g1' });
    expect(usePostGroup).toHaveBeenLastCalledWith('g1');
    expect(out).toContain('Duplicate post');
    expect(out).toContain('Winter sale starts today');
    expect(out).toContain('#winter');
    expect(out).toContain('Send to client for approval');
    expect(out).not.toMatch(/>Update<|Looks good to me/);
  });

  it('leaves the date of a copy empty when it could be a run of the series', () => {
    const date = (props: { group: string | null; copyFrom?: string }) =>
      /<input[^>]*id="post-date"[^>]*>/.exec(composer(props))![0];
    expect(date({ group: null, copyFrom: 'g1' })).toContain('value=""');
    expect(date({ group: 'g1' })).toContain('value="2026-12-01T');
  });

  it('still edits the post itself', () => {
    const out = composer({ group: 'g1' });
    expect(out).toContain('Edit post');
    expect(out).toContain('>Update<');
  });

  it('opens files that come with a new post in the tray, and says where a PDF can go', () => {
    const file = (name: string, type: string) => new File(['x'], name, { type });
    const out = composer({
      group: null,
      initialFiles: [file('plan.pdf', 'application/pdf'), file('a.jpg', 'image/jpeg')],
    });
    expect(out).toContain('1 of 2');
    expect(out).toContain('Add to Documents for approval');
    expect(out).toContain('Write the text of the post');
    expect(out).toMatch(/Add to post<\/button>/);
  });
});
