import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PortalContentDto, PortalPostItem } from '../../../types/portal-content';
import { PortalCalendar } from './portal-calendar';
import { PostSheet } from './post-sheet';

const NOW = '2026-12-26T06:00:00.000Z';
const timeZone = 'Asia/Kolkata';

function item(text: string, extra: Partial<PortalPostItem> = {}): PortalPostItem {
  const channel = (provider: string) => ({
    name: 'Aroma',
    username: null,
    provider,
    picture: null,
    text,
    media: [],
    comments: [],
  });
  return {
    id: text,
    group: text,
    // 1 January, ten past midnight in India.
    date: '2026-12-31T18:40:00.000Z',
    state: 'needs_you',
    text,
    media: [],
    notes: [],
    channels: [channel('instagram'), channel('facebook')],
    ...extra,
  };
}
const page = (posts: PortalPostItem[]): PortalContentDto => ({
  month: '2027-01',
  now: NOW,
  today: '2026-12-26',
  timeZone,
  items: posts,
  needsYou: posts.filter((post) => post.state === 'needs_you'),
});
const calendar = (posts: PortalPostItem[], canAct = true) =>
  renderToStaticMarkup(createElement(PortalCalendar, { initial: page(posts), canAct }));
const sheet = (post: PortalPostItem, canAct = true) =>
  renderToStaticMarkup(
    createElement(PostSheet, {
      item: post,
      now: NOW,
      timeZone,
      canAct,
      onChanged: () => {},
      onStale: () => {},
    })
  );

describe('PortalCalendar', () => {
  it('counts what needs the client and names the next time', () => {
    const out = calendar([
      item('Late', { date: '2026-12-24T05:00:00.000Z' }),
      item('New year'),
      item('Agreed', { state: 'approved' }),
    ]);
    expect(out).toContain('2 posts need you');
    expect(out).toContain('Next one is planned for Fri 1 Jan, 12:10 am.');
    expect(out).toContain('1 is past the planned time');
    expect(out).toContain('Approve all shown (2)');
    expect(out).toContain('Needs you, Fri 1 Jan, 12:10 am, Instagram, Facebook, New year');
  });

  it('offers no approval to a client who may only look', () => {
    const posts = [item('One'), item('Two')];
    expect(calendar(posts, false)).not.toContain('Approve all');
    expect(sheet(posts[0]!, false)).not.toMatch(/>Approve<|Ask for a change/);
    expect(calendar([])).toContain('Nothing needs you right now.');
  });
});

describe('PostSheet', () => {
  it('says which channels a decision covers', () => {
    const out = sheet(item('New year'));
    expect(out).toMatch(/Applies to: <\/span>Instagram, Facebook/);
    expect(out).toMatch(/>Approve<.*>Ask for a change<.*>Leave a note</);
  });

  it('says that a failed post is delayed and the team is on it', () => {
    const out = sheet(item('Late', { state: 'delayed', date: '2026-12-24T05:00:00.000Z' }));
    expect(out).toContain('>Delayed<');
    expect(out).toContain(
      'Was planned for Thu 24 Dec, 10:30 am. It is delayed, and your team is on it.'
    );
    expect(out).not.toMatch(/>Approve</);
  });

  it('says only that the team checks a post that may be live', () => {
    const out = sheet(item('Unsure', { state: 'checking', date: '2026-12-24T05:00:00.000Z' }));
    expect(out).toContain('>Being checked<');
    expect(out).toContain('Was planned for Thu 24 Dec, 10:30 am. Your team is checking it.');
    expect(out).not.toMatch(/delayed|>Approve</i);
  });

  it('does not call a post approved that the client was never asked about', () => {
    const out = sheet(item('Offer', { state: 'planned' }));
    expect(out).toContain('>Planned<');
    expect(out).toContain('Will go out on Fri 1 Jan, 12:10 am.');
    expect(out).not.toContain('Approved');
  });

  it('shows what the team filled in for the channel', () => {
    const post = item('Film');
    post.channels[0]!.details = [{ label: 'Title', value: 'Diwali film' }];
    expect(sheet(post)).toMatch(/<dt[^>]*>Title<\/dt><dd[^>]*>Diwali film<\/dd>/);
    expect(sheet(item('Film'))).not.toContain('<dl');
  });

  it('does not promise a past time for an approved post that is not out', () => {
    const out = sheet(item('Not out', { state: 'approved', date: '2026-12-24T05:00:00.000Z' }));
    expect(out).toContain('Planned for Thu 24 Dec, 10:30 am. It is not out yet.');
    expect(out).not.toContain('>Approve<');
  });

  it('shows no preview while the team works on the change', () => {
    const post = item('', {
      state: 'changes_asked',
      working: true,
      reason: 'Five brands',
      decidedAt: '2026-12-25T05:00:00.000Z',
    });
    const out = sheet(post);
    expect(out).toContain('Your team is working on your change.');
    expect(out).toContain('Five brands');
    expect(out).not.toMatch(/Preview on|>Approve</);
    expect(calendar([post])).toMatch(/Change asked, [^"]*Your team is working on your change/);
  });

  it('keeps the buttons in view on phones', () => {
    expect(sheet(item('New year'))).toMatch(/max-md:sticky[^>]*>.*>Approve</);
  });

  it('shows the change the client asked for once', () => {
    const at = '2026-12-25T05:00:00.000Z';
    const out = sheet(
      item('Offer', {
        state: 'changes_asked',
        reason: 'Five brands',
        decidedAt: at,
        notes: [{ at, text: 'Five brands' }],
      })
    );
    expect(out.match(/Five brands/g)).toHaveLength(1);
  });
});
