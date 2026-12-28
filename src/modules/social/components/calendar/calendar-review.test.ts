import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PostListItem } from '../../types/post';
import { SendToClientSummary } from '../posts/send-to-client';
import { CalendarPostChip } from './calendar-post-chip';
import { ClientApprovalText } from './client-approval-line';

/** What a person reads. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replaceAll('&quot;', '"')
    .replace(/\s+/g, ' ')
    .trim();

describe('calendar chip', () => {
  const post = {
    id: 'p1',
    group: 'g1',
    state: 'draft',
    approvalStep: 'REJECTED',
    content: 'Hello',
    media: [{ id: 'm1' }, { id: 'm2' }],
    clientNotes: [{ at: '2027-01-01T00:00:00Z', text: 'Other photo' }],
    channel: { id: 'c1', name: 'Aroma', picture: null, providerIdentifier: 'instagram' },
  } as unknown as PostListItem;
  const chip = (extra: Partial<PostListItem> = {}) =>
    text(
      renderToStaticMarkup(
        createElement(CalendarPostChip, { post: { ...post, ...extra }, onOpen: () => {} })
      )
    );

  it('shows the review step, the notes and the media', () => {
    expect(chip()).toContain('Change asked 1 client note 2 media');
    expect(chip({ approvalStep: 'CLIENT', clientNotes: [], media: [] })).toMatch(/With client$/);
  });
});

describe('client approval line', () => {
  const line = (since: string | null, activeLogins: number) =>
    text(
      renderToStaticMarkup(
        createElement(ClientApprovalText, {
          settings: { since, activeLogins },
          clientName: 'Aroma',
        })
      )
    );

  it('says if approval is on and if anyone can log in', () => {
    expect(line('2026-12-26T10:00:00Z', 1)).toMatch(/approval is on\..*has an active portal login/);
    expect(line(null, 0)).toMatch(/approval is off\..*has no active portal login/);
  });
});

describe('send to client summary', () => {
  const summary = (sent: boolean, whatsapp: 'now' | 'later' | null = null) =>
    text(
      renderToStaticMarkup(
        createElement(SendToClientSummary, {
          clientName: 'Aroma',
          going: [
            { group: 'g1', name: '"Offer one"', ok: true },
            { group: 'g2', name: '"Offer two"', ok: true },
          ],
          leftOut: [{ group: 'g3', name: '"Price"', ok: false, error: 'Finish the [HOLD] part' }],
          left: 4,
          sent,
          whatsapp,
        })
      )
    );

  it('names the client, the number, the one email and what is left out', () => {
    const ask = summary(false);
    expect(ask).toContain('2 posts go to Aroma for approval. The client gets one email');
    expect(ask).toContain('Left out (1) "Price" Finish the [HOLD] part');
    expect(ask).toContain('4 more can go in the next round');
    expect(summary(true)).toContain('2 posts went to Aroma');
  });

  it('says so when a WhatsApp message goes too', () => {
    expect(summary(false)).not.toContain('WhatsApp');
    expect(summary(false, 'now')).toContain('one WhatsApp message goes too.');
    expect(summary(false, 'later')).toMatch(/one WhatsApp message goes too, but later/);
    expect(summary(true, 'now')).not.toContain('WhatsApp');
  });
});
