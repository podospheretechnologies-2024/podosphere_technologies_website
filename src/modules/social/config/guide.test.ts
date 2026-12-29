import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GuideEntry } from '../types/guide';
import { socialNavGroups } from './app-nav';
import { CALENDAR_VIEWS } from './calendar';
import { GROWTH_TABS } from './growth-tabs';
import {
  GUIDE_ENTRIES,
  guideMenuPath,
  guidePageEntry,
  guidePlace,
  guideQuestions,
  guideRight,
  guideTourStops,
  visibleGuideEntries,
} from './guide';
import { RESEARCH_TABS } from './research';

const src = join(__dirname, '../../..');
const navKeys = socialNavGroups.flatMap((group) => group.items.map(({ key }) => key));
const BASE = '/dashboard/social';

/** Values of the address that a page knows. */
const TABS: Record<string, readonly string[]> = {
  [`${BASE}/growth?tab`]: GROWTH_TABS.map(({ id }) => id),
  [`${BASE}/research?tab`]: RESEARCH_TABS.map(({ id }) => id),
  [`${BASE}/inbox?tab`]: ['auto-replies', 'website-chat', 'saved-replies', 'report'],
  [`${BASE}/analytics?tab`]: ['publishing', 'audience'],
  [`${BASE}/settings?tab`]: ['sets', 'signatures', 'tags', 'hashtags'],
  [`${BASE}/ads?platform`]: ['meta', 'google'],
  [`${BASE}/calendar?view`]: CALENDAR_VIEWS,
};

/** Every string of the app, to look a button name up in. */
function appWords(): string {
  const read = (folder: string): string[] =>
    readdirSync(folder, { withFileTypes: true }).flatMap((file) => {
      const path = join(folder, file.name);
      if (file.isDirectory()) return file.name === 'guide' ? [] : read(path);
      const isOurs = /^guide/.test(file.name) || /\.test\.tsx?$/.test(file.name);
      return !isOurs && /\.tsx?$/.test(file.name) ? [readFileSync(path, 'utf8')] : [];
    });
  return [join(src, 'modules'), join(src, 'app')]
    .flatMap(read)
    .join('\n')
    .replaceAll('&amp;', '&')
    .replaceAll('&apos;', "'")
    .replace(/\s+/g, ' ');
}

const allTexts = (entry: GuideEntry) => [
  ...Object.values(entry.title),
  ...Object.values(entry.answer),
  ...entry.steps.en,
  ...entry.steps.hi,
];

describe('entries of the guide', () => {
  it('have an id of their own', () => {
    const ids = GUIDE_ENTRIES.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThan(55);
  });

  it.each(GUIDE_ENTRIES.map((entry) => [entry.id, entry] as const))(
    '%s leads to a page or tab that is there',
    (_, { href, nav }) => {
      expect(navKeys).toContain(nav);
      const [path, query] = href.split('?');
      expect(existsSync(join(src, 'app/(dashboard)', path, 'page.tsx'))).toBe(true);
      if (!query) return;
      const [name, value] = query.split('=');
      expect(TABS[`${path}?${name}`]).toContain(value);
    }
  );

  it('cover every menu item with the address of the menu', () => {
    for (const { items } of socialNavGroups)
      for (const item of items) {
        const page = GUIDE_ENTRIES.find(
          (entry) => entry.isPage && !entry.place && entry.nav === item.key
        );
        expect(page, item.key).toBeDefined();
        expect(page!.href.split('?')[0]).toBe(item.path);
        if (item.match) expect(page!.href).toBe(item.href);
      }
  });

  it('are complete and short in both languages', () => {
    for (const entry of GUIDE_ENTRIES) {
      expect(entry.steps.en.length, entry.id).toBe(entry.steps.hi.length);
      expect(entry.steps.en.length, entry.id).toBeGreaterThanOrEqual(1);
      expect(entry.steps.en.length, entry.id).toBeLessThanOrEqual(4);
      for (const text of allTexts(entry)) {
        expect(text.trim(), entry.id).not.toBe('');
        expect(text.length, `${entry.id}: ${text}`).toBeLessThanOrEqual(150);
        expect(text, entry.id).not.toMatch(/[!—–]/);
      }
    }
  });

  it('name buttons as they stand in the app, the same ones in both languages', () => {
    const app = appWords();
    const named = (texts: string[]) =>
      texts.flatMap((text) => [...text.matchAll(/“([^”]+)”/g)].map(([, name]) => name)).sort();
    for (const entry of GUIDE_ENTRIES) {
      expect(named(entry.steps.hi), entry.id).toEqual(named(entry.steps.en));
      for (const name of named(allTexts(entry))) {
        const isPlace = guidePlace(entry) === name || app.includes(name);
        expect(isPlace, `${entry.id}: “${name}”`).toBe(true);
      }
    }
  });
});

describe('visibleGuideEntries', () => {
  it('hides pages a member may not open', () => {
    const member = visibleGuideEntries('MEMBER', false);
    const navs = new Set(member.map(({ nav }) => nav));
    expect(navs).not.toContain('ops');
    expect(navs).not.toContain('meta-ads');
    expect(navs).not.toContain('google-ads');
    expect(member.map(({ href }) => href)).not.toContain('/dashboard/team');
    expect(navs).toContain('calendar');
  });

  it('shows the ads to a member with that right, and all to an owner', () => {
    expect(visibleGuideEntries('MEMBER', true).some(({ nav }) => nav === 'meta-ads')).toBe(true);
    expect(visibleGuideEntries('OWNER')).toHaveLength(GUIDE_ENTRIES.length);
    expect(visibleGuideEntries('ADMIN')).toHaveLength(GUIDE_ENTRIES.length);
  });
});

describe('guideRight', () => {
  it('knows which right a job needs', () => {
    expect(guideRight('schedule-post')).toBe('publish');
    expect(guideRight('client-data')).toBe('draft');
    expect(guideRight('theme')).toBeNull();
    // Every id in the list is an entry.
    expect(GUIDE_ENTRIES.filter(({ id }) => guideRight(id))).toHaveLength(22);
  });
});

describe('the open page', () => {
  const at = (address: string) => {
    const [path, query] = address.split('?');
    return guidePageEntry(GUIDE_ENTRIES, `${BASE}/${path}`, new URLSearchParams(query))?.id;
  };

  it('is found with its tab', () => {
    expect(at('calendar?view=list')).toBe('page-calendar');
    expect(at('growth')).toBe('page-growth');
    expect(at('growth?tab=creators')).toBe('page-creators');
    expect(at('growth?tab=performance')).toBe('page-shopify');
    expect(at('growth?tab=log')).toBe('page-growth');
    expect(at('research')).toBe('page-research');
    expect(at('research?tab=reels')).toBe('page-research-reels');
    expect(at('ads?platform=google')).toBe('page-google-ads');
    expect(at('clients/abc/portal')).toBe('page-clients');
    expect(at('nowhere')).toBeUndefined();
  });

  it('has 4 to 6 ready questions for everybody', () => {
    for (const role of ['OWNER', 'MEMBER'] as const) {
      const entries = visibleGuideEntries(role, false);
      for (const nav of [...navKeys, null]) {
        const questions = guideQuestions(entries, nav);
        expect(questions.length, `${role} ${nav}`).toBeGreaterThanOrEqual(4);
        expect(questions.length, `${role} ${nav}`).toBeLessThanOrEqual(6);
        expect(new Set(questions).size).toBe(questions.length);
      }
    }
  });

  it('is named like in the menu', () => {
    expect(guideMenuPath('calendar')).toBe('Social, Calendar');
    expect(guideMenuPath('overview')).toBe('Home');
    expect(guideMenuPath('gone')).toBe('');
  });
});

describe('the tour', () => {
  it('has eight stops, all in the menu of a member too', () => {
    expect(guideTourStops(GUIDE_ENTRIES)).toHaveLength(8);
    expect(guideTourStops(visibleGuideEntries('MEMBER', false))).toHaveLength(8);
  });
});
