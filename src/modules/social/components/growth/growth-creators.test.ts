import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { CreatorCollab, CreatorDeliverable, CreatorsPanel } from '../../types/creators';

const answer = vi.hoisted(() => ({ data: undefined as unknown }));
const saving = vi.hoisted(() => ({ isBusy: false }));
vi.mock('./creators-shared', async (load) => ({
  ...(await load<object>()),
  useAction: () => ({ isBusy: saving.isBusy, error: null, run: vi.fn() }),
}));
vi.mock('./growth-api', async (load) => ({
  ...(await load<object>()),
  useGrowth: (path: string | null) => ({
    data: path === '/creators' ? answer.data : undefined,
    mutate: vi.fn(),
  }),
}));

import { ConflictNote, type DrawerTab } from './creators-shared';
import { CreatorsTab, KeptFiles } from './growth-creators';
import { deliverableBody } from './growth-creators-deliverables';
import { CreatorDrawer, tabAfter } from './growth-creators-drawer';
import { isPersonDeleted } from './growth-creators-sections';

const rupees = (orders: number, amount: number) => ({
  orders,
  sales: orders ? [{ currency: 'INR', amount }] : [],
});
const updatedAt = '2026-12-28T00:00:00.000Z';
const deliverable = (extra: Partial<CreatorDeliverable> = {}): CreatorDeliverable => ({
  ...{ id: 'd1', kind: 'reel', dueDate: '2027-01-04', status: 'due', postUrl: null },
  ...{ postedAt: null, disclosure: 'not_checked', file: null, canDraft: false, updatedAt },
  reuse: {
    ...{ allowed: false, scope: null, proof: null, until: null },
    ...{ recordedBy: null, recordedAt: null },
  },
  ...extra,
});
const collab = (id: string, extra: Partial<CreatorCollab> = {}): CreatorCollab => ({
  ...{ id, title: `Reel ${id}`, stage: 'agreed', stageChangedAt: '2026-12-20T00:00:00.000Z' },
  ...{ dealType: 'paid', feeAmount: null, commissionPercent: null, productValue: null },
  ...{ agreedNote: null, deliverables: [], codes: [], link: null, waiting: [], updatedAt },
  creator: {
    ...{ id: `c-${id}`, name: `Creator ${id}`, instagram: `${id}.makes`, youtube: null },
    ...{ otherHandle: null, city: null, otherClients: null, worksElsewhere: false, updatedAt },
    contact: { phone: '+91 90000 00000', email: null, notes: null },
  },
  sales: {
    ...{ sure: rupees(0, 0), likely: rupees(0, 0), total: rupees(0, 0), earlier: rupees(0, 0) },
  },
  estimate: { cost: 0, salesPerUnit: null },
  ...extra,
});
const panel = (extra: Partial<CreatorsPanel> = {}): CreatorsPanel => ({
  clientName: 'Asha',
  store: { connected: true, url: 'https://asha.in', currency: 'INR' },
  ...{ ordersReadAt: '2026-12-28T00:00:00.000Z', ordersUnreadSince: null },
  ...{ collabs: [collab('a')], canEdit: true, canApprove: true, isAdmin: true },
  ...extra,
});
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replaceAll('&#x27;', "'")
    .replaceAll('&amp;', '&')
    .replace(/\s+/g, ' ')
    .replace(/ ([.,:)])/g, '$1');
const renderTab = (data: CreatorsPanel) => {
  answer.data = data;
  return renderToStaticMarkup(createElement(CreatorsTab));
};
const viewer = { canEdit: false, canApprove: false, isAdmin: false };

/** The open section of the drawer; the others are there but hidden. */
const section = (tab: DrawerTab, row: CreatorCollab, extra: Partial<CreatorsPanel> = {}) => {
  const html = renderToStaticMarkup(
    createElement(CreatorDrawer, {
      ...{ collab: row, panel: panel({ collabs: [row], ...extra }), initialTab: tab },
      ...{ onChanged: async () => undefined, onClose: () => {} },
    })
  );
  const parts = html.split('role="tabpanel"').slice(1);
  expect(parts).toHaveLength(6);
  const open = parts.filter((part) => !/^[^>]*hidden=""/.test(part));
  expect(open).toHaveLength(1);
  return open[0]!.replace(/^[^>]*>/, '');
};

describe('the Creators tab', () => {
  it('lists creators by stage, with orders and what is due', () => {
    const html = renderTab(
      panel({
        collabs: [
          collab('a', {
            deliverables: [deliverable(), deliverable({ id: 'd2', kind: 'story', dueDate: null })],
            codes: [{ id: 'c1', code: 'PRIYA10', startsOn: '2026-12-01' }],
            sales: {
              ...{ sure: rupees(8, 9600), likely: rupees(4, 3000), total: rupees(12, 12600) },
              earlier: rupees(2, 1500),
            },
          }),
          collab('b', { stage: 'closed' }),
        ],
      })
    );
    const out = text(html);
    expect(out).toMatch(
      /Agreed 1 .*Creator a @a\.makes Reel a Paid 1 reel, 1 story Next due 4 Jan 2027/
    );
    expect(out).toMatch(/12 orders · ₹12,600 Sure 8 · Likely 4 Earlier click 2 \(not in total\)/);
    expect(out).toContain('Code PRIYA10');
    expect(out).toContain('No code or link yet');
    expect(out).toContain("Orders here can also be in Sales from posts. Don't add the two.");
    // Open work is unfolded, closed work folded.
    expect(html.match(/<details[^>]*open=""/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Stage of Creator a, Reel a"');
  });

  it('puts what waits on top, the longest first', () => {
    const out = text(
      renderTab(
        panel({
          collabs: [
            collab('a', { waiting: [{ kind: 'label_missing', days: null, count: 1 }] }),
            collab('b', { waiting: [{ kind: 'product_not_sent', days: 8, count: 1 }] }),
            collab('c', { waiting: [{ kind: 'past_due', days: 12, count: 2 }] }),
          ],
        })
      )
    );
    expect(out).toMatch(
      /Waiting \(3\) 2 deliverables are late, the oldest by 12 days Creator c .*Agreed 8 days ago, product not sent Creator b .*Ad label missing on a post Creator a/
    );
    expect(text(renderTab(panel()))).toContain('Nothing is waiting.');
  });

  it('starts empty, and says who can add somebody', () => {
    const out = text(renderTab(panel({ collabs: [] })));
    expect(out).toContain('No creators yet. Add the first one');
    expect(out).toContain('Add creator');
    expect(out).not.toMatch(/Waiting|Refresh orders/);
    const seen = text(renderTab(panel({ collabs: [], ...viewer })));
    expect(seen).toContain('Somebody who may draft');
    expect(seen).not.toContain('Add creator');
  });

  it('works without a store, and tells when orders are still to be read', () => {
    const store = { connected: false, url: null, currency: 'INR' };
    const out = text(renderTab(panel({ store, ordersReadAt: null })));
    expect(out).toContain('No Shopify store is connected, so orders cannot be counted.');
    expect(out).not.toMatch(/Refresh orders|have not been read/);
    expect(text(renderTab(panel({ ordersReadAt: null })))).toContain('have not been read yet');
    expect(text(renderTab(panel({ ordersUnreadSince: '2026-12-10T10:00:00.000Z' })))).toContain(
      'Orders from 10 Dec 2026 on still have to be read again'
    );
  });

  it('gives viewers nothing to change', () => {
    const html = renderTab(panel(viewer));
    expect(html).not.toMatch(/<select|Add creator|Refresh orders/);
  });
});

describe('the drawer', () => {
  it('shows contact details to edit, and to viewers only that they are hidden', () => {
    const row = collab('a');
    expect(section('details', row)).toContain('value="+91 90000 00000"');
    const hidden = { ...row, creator: { ...row.creator, contact: null } };
    const html = section('details', hidden, viewer);
    expect(html).not.toMatch(/<input|<textarea|Delete/);
    expect(text(html)).toContain('only shown to people who may draft');
  });

  it('says where the contact is when another client works with the creator as well', () => {
    const row = collab('a');
    const elsewhere = { ...row, creator: { ...row.creator, contact: null, worksElsewhere: true } };
    const html = section('details', elsewhere);
    expect(text(html)).toContain('Contact is with the team of another client.');
    expect(text(html)).not.toMatch(/Phone|Email/);
    expect(html).toContain('value="Creator a"');
    expect(text(section('details', elsewhere, viewer))).toContain(
      'Contact is with the team of another client.'
    );
  });

  it('shows no fee, note or estimate to people who may only look', () => {
    const row = collab('a', { estimate: null });
    const agreement = section('agreement', row, viewer);
    expect(agreement).not.toMatch(/<input|<textarea/);
    expect(text(agreement)).toContain('only shown to people who may draft or approve');
    expect(text(section('sales', row, viewer))).not.toMatch(/Estimate|Fill in the fee/);
  });

  it('takes no typing while something is saved', () => {
    const file = { id: 'm1', name: 'reel.mp4', url: '/files/reel.mp4', gone: false };
    const row = collab('a', { deliverables: [deliverable({ file })] });
    const open = (tab: DrawerTab) =>
      [
        ...section(tab, row)
          .replace(/<fieldset disabled=""[\s\S]*?<\/fieldset>/g, '')
          .matchAll(/<(?:input|select|textarea)[^>]*>/g),
      ].filter(([field]) => !/ disabled=""|type="file"/.test(field));
    expect(open('details')).not.toEqual([]);
    saving.isBusy = true;
    try {
      for (const tab of ['details', 'agreement', 'deliverables', 'code'] as const) {
        expect([tab, open(tab)]).toEqual([tab, []]);
      }
    } finally {
      saving.isBusy = false;
    }
  });

  it('moves through its tabs with the arrow keys', () => {
    expect(tabAfter('ArrowRight', 'details')).toBe('agreement');
    expect(tabAfter('ArrowLeft', 'details')).toBe('messages');
    expect(tabAfter('ArrowRight', 'messages')).toBe('details');
    expect(tabAfter('End', 'code')).toBe('messages');
    expect(tabAfter('Home', 'code')).toBe('details');
    expect(tabAfter('a', 'code')).toBeNull();
    const html = renderToStaticMarkup(
      createElement(CreatorDrawer, {
        ...{ collab: collab('a'), panel: panel(), initialTab: 'sales' as const },
        ...{ onChanged: async () => undefined, onClose: () => {} },
      })
    );
    expect(html.match(/role="tab"[^>]*tabindex="0"/g)).toHaveLength(1);
    expect(html).toMatch(/id="creator-tab-sales"[^>]*tabindex="0"/);
  });

  it('sends only a day that belongs there, and clears one that was emptied', () => {
    expect(deliverableBody({ status: 'due' }, false)).toEqual({ status: 'due' });
    expect(deliverableBody({ dueDate: '', postedAt: '' }, true)).toEqual({
      ...{ dueDate: null, postedAt: null },
    });
    expect(deliverableBody({ postedAt: '2027-01-02' }, false)).toEqual({});
  });

  it('shows what somebody else saved, and which files had to stay', () => {
    const items = [{ label: 'Fee (INR)', value: '5000' }];
    const note = renderToStaticMarkup(createElement(ConflictNote, { items, onTakeSaved: vi.fn() }));
    expect(text(note)).toContain('is now: Fee (INR): 5000 Save replaces it with what you typed.');
    const kept = renderToStaticMarkup(
      createElement(KeptFiles, { names: ['a.mp4', 'b.mp4'], onHide: vi.fn() })
    );
    expect(text(kept)).toContain('These files were kept in the media library');
    expect(text(kept)).toContain('a.mp4, b.mp4');
  });

  it('asks for the ad label on every deal', () => {
    const note = 'Paid, gifted or commission posts in India need a clear label';
    for (const dealType of ['paid', 'gifted', 'affiliate'] as const) {
      for (const tab of ['agreement', 'deliverables'] as const) {
        expect(text(section(tab, collab('a', { dealType })))).toContain(note);
      }
    }
    const posted = deliverable({ status: 'posted', postUrl: 'https://instagram.com/reel/x' });
    const out = section('deliverables', collab('a', { deliverables: [posted] }));
    expect(text(out)).toContain('Not checked Label seen Label missing');
    expect(out).toContain('rel="noopener noreferrer"');
  });

  it('offers a draft only with a file and a permission', () => {
    const file = { id: 'm1', name: 'reel.mp4', url: '/files/reel.mp4', gone: false };
    const reuse = {
      ...{ allowed: true, scope: 'Own Instagram', proof: 'Mail', until: '2026-12-01' },
      ...{ recordedBy: 'Riya', recordedAt: '2026-11-01T00:00:00.000Z' },
    };
    const of = (extra: Partial<CreatorDeliverable>, rights = {}) =>
      text(section('deliverables', collab('a', { deliverables: [deliverable(extra)] }), rights));
    expect(of({ file, reuse, canDraft: true })).toContain('Make a draft from it');
    expect(of({ file, reuse, canDraft: true })).toContain('Written down by Riya on 1 Nov 2026');
    const ended = of({ file, reuse });
    expect(ended).toContain('Permission to use the file: ended, was until 1 Dec 2026');
    expect(ended).not.toContain('Make a draft');
    expect(of({ file })).toContain('not written down');
    // A permission is for one file, so there is none to write down without it.
    expect(of({})).not.toContain('Permission to use the file');
    expect(of({ file, reuse })).toContain('Another file needs a new permission.');
    expect(of({ file, reuse, canDraft: true }, viewer)).not.toMatch(/Make a draft|Save|Upload/);
  });

  it('labels how sure the orders are, and what the estimate leaves out', () => {
    const row = collab('a', {
      codes: [{ id: 'c1', code: 'PRIYA10', startsOn: '2026-12-01' }],
      ...{ feeAmount: 3000, commissionPercent: 10, productValue: 740 },
      sales: {
        ...{ sure: rupees(8, 9600), likely: rupees(4, 3000), total: rupees(12, 12600) },
        earlier: rupees(2, 1500),
      },
      estimate: { cost: 5000, salesPerUnit: 2.52 },
    });
    const out = text(section('sales', row));
    expect(out).toMatch(/Sure: coupon .*8 ₹9,600 Likely: last click .*4 ₹3,000 Total .*12 ₹12,600/);
    expect(out).toMatch(/Earlier click \(not in total\) .*2 ₹1,500/);
    expect(out).toContain('Estimated cost: ₹5,000 Fee ₹3,000 + 10% of ₹12,600 + product ₹740');
    expect(out).toContain('Tracked sales per ₹1 of estimated cost: ₹2.52');
    expect(out).toContain('Product cost and margin are not included.');
    expect(out).toContain('Nothing is paid from here.');

    const sales = [
      { currency: 'INR', amount: 12600 },
      { currency: 'USD', amount: 90 },
    ];
    const mixed = { ...row, sales: { ...row.sales, total: { orders: 13, sales } } };
    expect(out).not.toContain('uses only the sales in INR');
    expect(text(section('sales', mixed))).toMatch(
      /\+ 10% of ₹12,600 \+ product .*This estimate uses only the sales in INR/
    );

    const none = text(section('sales', collab('a')));
    expect(none).toContain('Add a coupon code or make a link first.');
    expect(none).toContain('Fill in the fee, commission or value of the product');
    expect(none).not.toContain('Tracked sales per');
  });

  it('counts openings of the link, and needs a store to make one', () => {
    const link = { shortUrl: 'https://app.test/l/abc', targetUrl: 'https://asha.in', clicks: 1240 };
    expect(text(section('code', collab('a', { link })))).toContain('1,240 link openings');
    const store = { connected: false, url: null, currency: 'INR' };
    const out = text(section('code', collab('a'), { store }));
    expect(out).toContain("Connect this client's Shopify store in Setup to make a link.");
    expect(out).not.toContain('Make link');
    expect(out).toContain('Add code');
  });

  it('has texts to copy and no way to send them', () => {
    const out = text(section('messages', collab('a')));
    expect(out).toContain('Nothing is sent from here.');
    expect(out).toMatch(/Hi Creator a, thank you for saying yes!.*Copy/);
    expect(out).not.toMatch(/Send now|Send message/);
  });

  it('knows when deleting work deletes the person as well', () => {
    const [a, b] = [collab('a'), collab('b')];
    const same = { ...b, creator: a.creator };
    expect(isPersonDeleted('collab', a, { collabs: [a, b] })).toBe(true);
    expect(isPersonDeleted('collab', a, { collabs: [a, same] })).toBe(false);
    expect(isPersonDeleted('creator', a, { collabs: [a, same] })).toBe(true);
    const shared = { ...a, creator: { ...a.creator, worksElsewhere: true } };
    expect(isPersonDeleted('collab', shared, { collabs: [shared] })).toBe(false);
    expect(isPersonDeleted('creator', shared, { collabs: [shared] })).toBe(false);
    expect(isPersonDeleted('everywhere', shared, { collabs: [shared] })).toBe(true);
  });

  it('offers the export and the deletion to people who may approve', () => {
    const out = text(section('details', collab('a')));
    expect(out).toContain('Download everything (JSON)');
    expect(out).toContain('Delete…');
    const drafter = text(section('details', collab('a'), { canApprove: false }));
    expect(drafter).not.toMatch(/Download everything|Delete…/);
  });
});
