import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PortalContentDto, PortalPostItem } from '../../../types/portal-content';
import { ApproveAll } from './approve-all';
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

describe('the list of days on a phone', () => {
  const list = (month: string, today: string, posts: PortalPostItem[]) => {
    const initial = { ...page(posts), month, today, needsYou: [] };
    const out = renderToStaticMarkup(createElement(PortalCalendar, { initial, canAct: true }));
    return {
      days: [...out.matchAll(/id="day-([\d-]+)"/g)].map(([, day]) => day),
      earlier: out.includes('Show earlier days'),
      out,
    };
  };
  const posts = [
    item('Old', { date: '2027-01-04T05:00:00.000Z' }),
    item('Now', { date: '2027-01-20T05:00:00.000Z' }),
    item('Next', { date: '2027-01-25T05:00:00.000Z' }),
  ];

  it('starts at today, with the earlier days behind a button', () => {
    expect(list('2027-01', '2027-01-20', posts)).toMatchObject({
      days: ['2027-01-20', '2027-01-25'],
      earlier: true,
    });
    const over = list('2027-01', '2027-01-30', posts);
    expect(over).toMatchObject({ days: [], earlier: true });
    expect(over.out).toContain('Nothing more is planned here yet.');
  });

  it('shows a month that is over, or still to come, whole', () => {
    for (const today of ['2027-02-02', '2026-12-26']) {
      expect(list('2027-01', today, posts)).toMatchObject({
        days: ['2027-01-04', '2027-01-20', '2027-01-25'],
        earlier: false,
      });
    }
  });
});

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

  it('lists every waiting post when it is opened from a reminder', () => {
    const initial = page(['One', 'Two', 'Three', 'Four'].map((text) => item(text)));
    const from = (showWaiting: boolean) =>
      renderToStaticMarkup(createElement(PortalCalendar, { initial, canAct: true, showWaiting }));
    expect(from(false)).toContain('Show all 4');
    expect(from(true)).toContain('Approve all shown (4)');
  });

  it('counts the documents that wait', () => {
    const withDocuments = (posts: PortalPostItem[], waitingDocuments: number) =>
      renderToStaticMarkup(
        createElement(PortalCalendar, { initial: page(posts), waitingDocuments, canAct: true })
      );
    const alone = withDocuments([], 1);
    expect(alone).toContain('1 document needs you');
    expect(alone).toContain('Open the document in the list above.');
    expect(alone).not.toContain('Nothing needs you');
    expect(withDocuments([item('One')], 2)).toContain('1 post and 2 documents need you');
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

describe('a new version of a post', () => {
  const asked = { text: 'Other photo', at: '2026-12-25T05:00:00.000Z', slide: 2 };
  it('shows what the client asked for next to before and now', () => {
    const out = sheet(
      item('New text', {
        notes: [{ ...asked, kind: 'change' }],
        changes: {
          asked,
          channels: [{ channels: 'Instagram', text: { before: 'Old text', now: 'New text' } }],
          added: [],
          removed: [],
        },
      })
    );
    expect(out).toContain('New version');
    expect(out).toMatch(/You asked: <\/span>Slide 2: Other photo/);
    expect(out).toMatch(/>Before<.*Old text.*>Now<.*New text/);
    // Not a second time under "Your notes".
    expect(out.match(/Other photo/g)).toHaveLength(1);
  });
});

describe('ApproveAll', () => {
  it('says what is inside each post before the yes', () => {
    const slides = ['a', 'b', 'c'].map((name) => ({
      url: `/${name}.jpg`,
      type: 'image' as const,
      format: 'post' as const,
      alt: null,
    }));
    const carousel = item('Carousel');
    carousel.channels = carousel.channels.map((channel) => ({ ...channel, media: slides }));
    const out = renderToStaticMarkup(
      createElement(ApproveAll, {
        items: [carousel, item('Words')],
        now: NOW,
        timeZone,
        onChanged: () => {},
        onClose: () => {},
      })
    );
    expect(out).toContain('>3 slides<');
    expect(out).toContain('>Text only<');
    expect(out.match(/Look at all of it/g)).toHaveLength(2);
  });
});
