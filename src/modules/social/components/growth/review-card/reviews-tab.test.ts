import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PraiseItem, ReviewCardsResponse } from '../../../types/review-card';

const page = vi.hoisted(() => ({
  overview: {} as object,
  inbox: {} as object,
  rights: { canDraft: true, canPublish: false, canApprove: true },
}));
vi.mock('../growth-api', async (original) => ({
  ...(await original<object>()),
  useGrowth: (path: string) => ({
    mutate: () => {},
    isLoading: false,
    ...(path.endsWith('/inbox') ? page.inbox : page.overview),
  }),
}));
vi.mock('../product-post/use-picture-preview', () => ({
  usePicturePreview: () => ({
    url: null,
    warnings: [],
    error: null,
    isLoading: true,
    retry: () => {},
  }),
}));
vi.mock('../../../hooks/use-channels', () => ({
  useChannels: () => ({
    data: {
      channels: ['instagram', 'facebook', 'pinterest'].map((provider) => ({
        id: provider,
        name: `My ${provider}`,
        picture: null,
        providerIdentifier: provider,
        providerName: provider,
        disabled: false,
        refreshNeeded: false,
        inBetweenSteps: false,
      })),
      providers: [{ identifier: 'instagram', name: 'Instagram', maxLength: 2200 }],
    },
  }),
}));
vi.mock('../../../hooks/use-client-rights', () => ({ usePostRights: () => page.rights }));

import { reviewBlocker, ReviewsTab } from './reviews-tab';
import type { ReviewDraft } from './words-step';

const LINK = 'https://g.page/r/CTestTest/review';
const overview = (part: Partial<ReviewCardsResponse> = {}): ReviewCardsResponse => ({
  cards: [],
  reviewUrl: null,
  language: 'hinglish',
  brandReady: true,
  ...part,
});
const praise: PraiseItem = {
  id: 'm1',
  text: 'Such lovely work',
  firstName: 'priya',
  source: 'instagram',
  isPrivate: true,
  date: '2026-12-20T10:00:00Z',
};
const tab = (startWith?: Partial<ReviewDraft>) =>
  renderToStaticMarkup(createElement(ReviewsTab, { startWith }));

beforeEach(() => {
  page.overview = { data: overview() };
  page.inbox = { data: { messages: [praise] } };
  page.rights = { canDraft: true, canPublish: false, canApprove: true };
});

describe('ReviewsTab', () => {
  it('starts with the words only', () => {
    const out = tab();
    expect(out).toContain('Paste the review exactly as the customer wrote it');
    expect(out).not.toContain('Save drafts');
  });

  it('asks for the consent before a save, and never ticks it itself', () => {
    const out = tab({ pasted: 'So soft', name: 'Priya Sharma' });
    expect(out).toMatch(/type="checkbox"/);
    expect(out).not.toMatch(/checked=""/);
    expect(out).toMatch(/disabled=""[^>]*>Save drafts/);
    expect(out).toContain('Tick in step 2 that the customer agreed.');
    expect(out).toContain('Only “Priya” goes on the picture.');
    expect(out).toContain('Apna experience share karne ke liye thank you, Priya ji.');
    expect(out).toMatch(/aria-pressed="true"[^>]*>No rating/);
  });

  it('names personal data and goes no further until it is gone', () => {
    const text = 'Call me on 98765 43210';
    const blocked = tab({ pasted: text });
    expect(blocked).toMatch(/role="alert".*98765 43210.*a phone number.*Replace with “…”/);
    expect(blocked).not.toContain('Save drafts');
    const clean = tab({ pasted: text, hidePersonal: true });
    expect(clean).toContain('Call me on …');
    expect(clean).toContain('Save drafts');
  });

  it('offers to shorten a long review and shows what is left', () => {
    const pasted = 'lovely '.repeat(80);
    expect(tab({ pasted })).toMatch(/Too long.*Show about 320 characters.*Show about 160/);
    const short = tab({ pasted, shortenTo: 160 });
    expect(short).toMatch(/On the picture.*lovely…/);
    expect(short).toContain('Back to the whole review');
  });

  it('warns gently about a claim', () => {
    const out = tab({ pasted: 'It cured my acne' });
    expect(out).toContain('Check with the client before you post it.');
    expect(out).toContain('Save drafts');
  });

  it('shows the inbox in every state, and says that both kinds need a yes', () => {
    const out = tab({ way: 'inbox' });
    expect(out).toContain('needs the customer’s yes just like a private message');
    expect(out).toMatch(/Such lovely work.*Private message.*priya · Instagram · 20 Dec 2026/);
    page.inbox = { data: { messages: [] } };
    expect(tab({ way: 'inbox' })).toContain('labelled “praise” yet');
    page.inbox = { isLoading: true };
    expect(tab({ way: 'inbox' })).toContain('Reading the inbox');
    page.inbox = { error: new Error('No right') };
    expect(tab({ way: 'inbox' })).toMatch(/role="alert".*No right.*Try again/);
  });

  it('tells Google’s rules and offers the code once there is a link', () => {
    const none = tab();
    expect(none).toContain('never offer a gift or a discount');
    expect(none).toContain('not only the happy ones');
    expect(none).toContain('Ask for reviews');
    expect(none).not.toContain('kind=svg');
    page.overview = { data: overview({ reviewUrl: LINK }) };
    const out = tab();
    expect(out).toContain(`href="${LINK}"`);
    for (const query of ['kind=svg', 'size=1024', 'size=2048', 'kind=card&amp;language=hinglish']) {
      expect(out).toContain(query);
    }
  });

  it('lists earlier cards with who confirmed the consent', () => {
    const card = {
      id: 'c1',
      text: 'So soft',
      firstName: 'Priya',
      source: 'google' as const,
      rating: 4,
      consentAt: '2026-12-20T10:00:00Z',
      consentBy: 'Asha',
      consentNote: 'WhatsApp message',
      drafts: 2,
      createdAt: '2026-12-20T10:00:00Z',
    };
    page.overview = { data: overview({ cards: [card] }) };
    const out = tab();
    expect(out).toContain('Priya · Google · 4 of 5 · 2 drafts, 20 Dec 2026');
    expect(out).toContain('Consent confirmed by Asha on 20 Dec 2026: WhatsApp message');
    expect(out).toContain('>Delete<');
  });

  it('only shows things to somebody who may only look', () => {
    page.rights = { canDraft: false, canPublish: false, canApprove: false };
    page.overview = { data: overview({ reviewUrl: LINK }) };
    const out = tab();
    expect(out).toContain('View only.');
    expect(out).toContain('kind=svg');
    expect(out).not.toMatch(/Paste the review|>Delete<|>Change<|Save link/);
  });

  it('says when it loads and when that fails', () => {
    page.overview = { isLoading: true };
    expect(tab()).toContain('Loading the review link');
    page.overview = { error: new Error('Server is away') };
    expect(tab()).toMatch(/role="alert".*Server is away.*Try again/);
  });
});

describe('reviewBlocker', () => {
  const ready = { wordsProblem: null, consent: true, drafts: 1, hasCaption: true };
  it('names the first thing that is missing', () => {
    expect(reviewBlocker(ready)).toBeNull();
    expect(reviewBlocker({ ...ready, consent: false })).toMatch(/agreed/);
    expect(reviewBlocker({ ...ready, drafts: 0 })).toMatch(/channel/);
    expect(reviewBlocker({ ...ready, hasCaption: false })).toMatch(/caption/);
    expect(reviewBlocker({ ...ready, wordsProblem: 'Too long' })).toBe('Too long');
  });
});
