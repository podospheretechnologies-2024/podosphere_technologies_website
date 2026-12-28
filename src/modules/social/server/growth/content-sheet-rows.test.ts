import { describe, expect, it } from 'vitest';
import type { GoogleSheetRow } from '../../types/google-sheets';
import {
  clientRows,
  draftBrief,
  draftText,
  isClosed,
  namedPlatforms,
  otherClientsTab,
  parseTime,
  rowChannels,
  rowKey,
  rowMinute,
  SEVERAL_BRANDS,
  SHARED_SHEET,
} from './content-sheet-rows';

/** The headers of a real client sheet. */
const REAL = {
  '#': '1',
  Date: '04-Jan-2027',
  Day: 'Mon',
  Brand: 'Siyara',
  Format: 'Reel',
  Pillar: 'Education',
  Topic: 'Winter skin care',
  'Hook (first 3 sec / headline)': 'Stop washing your face like this',
  'Script / Slide Outline': '1. Wrong way\n2. Right way',
  'Caption & CTA': 'Your skin needs care in winter. CTA: Save this for later',
};

function row(values: Record<string, string>, extra: Partial<GoogleSheetRow> = {}) {
  return {
    sheetName: 'Jan',
    rowIndex: 2,
    dateValue: '2027-01-04',
    content: '',
    values,
    ...extra,
  } as GoogleSheetRow & {
    dateValue: string;
  };
}

describe('draftText', () => {
  it('uses the caption column of the real sheet, with the CTA on its own line', () => {
    expect(draftText(REAL)).toEqual({
      text: 'Your skin needs care in winter.\nSave this for later',
    });
  });

  it('never falls back to the topic, hook, script or pillar', () => {
    expect(draftText({ ...REAL, 'Caption & CTA': ' ' })).toEqual({ problem: 'No caption yet' });
    expect(draftText({ ...REAL, 'Caption & CTA': 'TBD' })).toEqual({ problem: 'No caption yet' });
    expect(
      draftText({ Date: 'x', Topic: 'A', Hook: 'B', Script: 'C', 'Content Pillar': 'D' })
    ).toEqual({
      problem: 'No caption column in this tab',
    });
  });

  it('prefers the caption over other text columns, in any column order', () => {
    expect(
      draftText({
        'Content Pillar': 'Fun',
        Content: 'Idea',
        'Caption status': 'Done',
        Caption: 'Text',
      })
    ).toEqual({ text: 'Text' });
    expect(draftText({ Content: 'Idea', Caption: '' })).toEqual({ problem: 'No caption yet' });
    expect(draftText({ Content: 'Text' })).toEqual({ text: 'Text' });
  });

  it('keeps the line breaks around a CTA and text that only mentions one', () => {
    const text = (caption: string) => draftText({ Caption: caption });
    expect(text('One\n\nCTA: Shop now\n#tag')).toEqual({ text: 'One\n\nShop now\n#tag' });
    expect(text('One | CTA - Shop now')).toEqual({ text: 'One\nShop now' });
    expect(text('One (CTA: Shop now)')).toEqual({ text: 'One\nShop now' });
    expect(text('CTA: Shop now')).toEqual({ text: 'Shop now' });
    expect(text('One\nCTA:')).toEqual({ text: 'One' });
    expect(text('A strong CTA wins')).toEqual({ text: 'A strong CTA wins' });
  });
});

describe('draftBrief', () => {
  it('lists the lines that exist', () => {
    expect(draftBrief(REAL)).toBe(
      'Format: Reel\nTopic: Winter skin care\nHook: Stop washing your face like this\nScript: 1. Wrong way\n2. Right way'
    );
    expect(draftBrief({ Topic: 'Tea', Hook: '' })).toBe('Topic: Tea');
    expect(draftBrief({ Caption: 'Text' })).toBeNull();
  });
});

describe('isClosed', () => {
  it('skips finished and stopped rows only', () => {
    for (const status of [
      'Posted',
      'published ',
      'DONE',
      'Cancelled',
      'Canceled',
      'Rejected',
      'On hold',
    ]) {
      expect(isClosed({ Status: status }), status).toBe(true);
    }
    for (const status of [
      '',
      'Approved',
      'Pending',
      'Not posted',
      'To be published',
      'Not yet done',
    ]) {
      expect(isClosed({ Status: status }), status).toBe(false);
    }
  });
});

describe('rowChannels', () => {
  const channels = [
    { id: 'ig', providerIdentifier: 'instagram' },
    { id: 'fb', providerIdentifier: 'facebook' },
    { id: 'li', providerIdentifier: 'linkedin' },
  ];
  const ids = (platform: string, from = channels) => {
    const out = rowChannels({ Platform: platform }, from);
    return 'problem' in out ? out.problem : out.channels.map((channel) => channel.id);
  };

  it('reads names and short names', () => {
    expect(ids('IG')).toEqual(['ig']);
    expect(ids('Insta + FB')).toEqual(['ig', 'fb']);
    expect(ids('ig/li')).toEqual(['ig', 'li']);
    expect(ids('Facebook & LinkedIn, X')).toEqual(['fb', 'li']);
    expect(ids('Meta')).toEqual(['ig', 'fb']);
  });

  it('uses Instagram and Facebook when no platform is named', () => {
    expect(ids('')).toEqual(['ig', 'fb']);
    expect(ids('All')).toEqual(['ig', 'fb']);
    expect(ids('', [channels[2]])).toBe('Instagram or Facebook not connected');
  });

  it('sends LinkedIn to the page or the profile, never to both', () => {
    const both = [...channels, { id: 'page', providerIdentifier: 'linkedin-page' }];
    expect(ids('LinkedIn', both)).toEqual(['page']);
    expect(ids('LinkedIn Page, IG', both)).toEqual(['ig', 'page']);
    expect(ids('LinkedIn (personal)', both)).toEqual(['li']);
    expect(ids('LinkedIn', [both[3]])).toEqual(['page']);
    expect(ids('LinkedIn Page')).toEqual(['li']);
    // Part of the key that stops a row from being added twice.
    expect(namedPlatforms({ Platform: 'LinkedIn Page' })).toEqual(['linkedin']);
  });

  it('gives the reason when only other platforms are named', () => {
    expect(ids('YouTube, X')).toBe('YouTube and X not connected');
    expect(ids('LinkedIn', channels.slice(0, 2))).toBe('LinkedIn not connected');
  });
});

describe('parseTime', () => {
  it('reads clear times only', () => {
    const minute = (h: number, m = 0) => h * 60 + m;
    expect(parseTime('6:30 PM')).toBe(minute(18, 30));
    expect(parseTime('6 pm IST')).toBe(minute(18));
    expect(parseTime('6.30 p.m.')).toBe(minute(18, 30));
    expect(parseTime('12 AM')).toBe(0);
    expect(parseTime('18:30')).toBe(minute(18, 30));
    expect(parseTime('18:30:00')).toBe(minute(18, 30));
    expect(parseTime('6-7 PM')).toBe(minute(18));
    expect(parseTime('11 - 1 PM')).toBe(minute(11));
    for (const raw of ['Evening', '7', '25:00', '10:75', 'Slot 2'])
      expect(parseTime(raw), raw).toBeNull();
  });

  it('finds the time column', () => {
    expect(rowMinute({ 'Posting Time (IST)': '7 PM', 'Shoot time': '9 AM' })).toBe(19 * 60);
    expect(rowMinute(REAL)).toBeNull();
  });
});

describe('rowKey', () => {
  it('survives a moved row and an edited caption, not another day, topic, tab or platform', () => {
    const key = rowKey(row(REAL), 'a');
    expect(
      rowKey(row({ ...REAL, '#': '9', Topic: ' winter  Skin-care ' }, { rowIndex: 40 }), 'b')
    ).toBe(key);
    expect(rowKey(row(REAL, { dateValue: '2027-01-05' }), 'a')).not.toBe(key);
    expect(rowKey(row(REAL, { sheetName: 'Feb' }), 'a')).not.toBe(key);
    expect(rowKey(row({ ...REAL, Topic: 'Other' }), 'a')).not.toBe(key);
    expect(rowKey(row({ ...REAL, Platform: 'IG' }), 'a')).not.toBe(key);
    expect(rowKey(row({ ...REAL, Platform: 'IG' }), 'a')).toBe(
      rowKey(row({ ...REAL, Platform: 'Instagram' }), 'a')
    );
  });

  it('uses the caption when there is no topic, also in Hindi', () => {
    expect(rowKey(row({}), 'नमस्ते!')).toBe(rowKey(row({}), ' नमस्ते'));
    expect(rowKey(row({}), 'नमस्ते')).not.toBe(rowKey(row({}), 'नमस्कार'));
  });
});

describe('clientRows', () => {
  const siyara = row({ Brand: 'Siyara ' });
  const saajh = row({ Brand: 'saajh' }, { rowIndex: 3 });
  const blank = row({ Brand: '' }, { rowIndex: 4 });
  const other = row({ Brand: 'Siyara' }, { sheetName: 'Feb' });
  const all = [siyara, saajh, blank, other];
  const none = { tab: null, brand: null };

  it('makes nothing from several brands until one is chosen', () => {
    const out = clientRows(all, none, []);
    expect(out).toMatchObject({ rows: [], brands: ['saajh', 'Siyara'], problem: SEVERAL_BRANDS });
  });

  it('keeps only rows that carry the chosen brand', () => {
    const out = clientRows(all, { tab: null, brand: ' SIYARA' }, []);
    expect(out.rows).toEqual([siyara, other]);
    expect(out.shown).toEqual(out.rows);
    expect(clientRows(all, { tab: 'Jan', brand: 'siyara' }, []).rows).toEqual([siyara]);
  });

  it('makes nothing when the chosen brand is gone, or the sheet has no brand column', () => {
    expect(clientRows([saajh], { tab: null, brand: 'Siyara' }, [])).toMatchObject({
      rows: [],
      shown: [],
    });
    expect(clientRows([row({ Topic: 'A' })], { tab: null, brand: 'Siyara' }, []).problem).toContain(
      'not in this sheet'
    );
  });

  it('needs no choice for one brand, and does not take "Client approval" for a brand', () => {
    const rows = [
      row({ Client: 'A', 'Client approval': 'Yes' }),
      row({ Client: '', 'Client approval': 'No' }),
    ];
    expect(clientRows(rows, none, [])).toMatchObject({ rows, brands: ['A'], problem: null });
  });

  it("leaves another client's tab or brand alone", () => {
    const plain = [row({ Topic: 'A' }), row({ Topic: 'B' }, { sheetName: 'Client B' })];
    expect(clientRows(plain, none, [{ tab: 'Client B', brand: null }]).rows).toEqual([plain[0]]);
    expect(clientRows(plain, { tab: 'Client B', brand: null }, [none]).rows).toEqual([plain[1]]);
    expect(
      clientRows([siyara], { tab: 'Jan', brand: null }, [{ tab: null, brand: 'siyara' }]).rows
    ).toEqual([]);
  });

  it('makes nothing when two clients are linked to exactly the same rows', () => {
    const rows = [row({ Topic: 'A' })];
    expect(clientRows(rows, none, [none])).toMatchObject({
      rows: [],
      shown: rows,
      problem: SHARED_SHEET,
    });
  });
});

describe('a tab per client', () => {
  it('finds a tab named after another client, by whole words', () => {
    const others = ['Acme Foods', 'Jan Jewels Pvt', 'VS'];
    const find = (...tabs: string[]) => otherClientsTab(tabs, 'Siyara Beauty', others);
    expect(find('Siyara', 'ACME foods - Jan')).toBe('ACME foods - Jan');
    expect(find('Acme')).toBe('Acme');
    expect(find('January 2027', 'February 2027', 'Sheet1', 'VSLL', '2027')).toBeNull();
    // A name that fits both clients is taken as this one's.
    expect(otherClientsTab(['Acme Jan'], 'Acme', ['Acme Foods'])).toBeNull();
  });
});
