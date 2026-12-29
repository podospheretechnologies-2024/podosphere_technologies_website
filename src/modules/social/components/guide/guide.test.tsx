import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SWRConfig } from 'swr';
import { describe, expect, it, vi } from 'vitest';
import { GUIDE_ENTRIES, guideTourStops } from '../../config/guide';
import { guideUrl } from '../../lib/guide.client';
import { GUIDE_WORDS } from '../../lib/guide-words';
import { GuideAnswerItem } from './guide-answer';
import { GuideAsk } from './guide-ask';
import { StepsCard, TourCard } from './guide-card';
import { GuidePanel } from './guide-panel';

const nothing = vi.fn();
const words = GUIDE_WORDS.en;
const entry = GUIDE_ENTRIES.find(({ id }) => id === 'schedule-post')!;

const panel = (over: Partial<ComponentProps<typeof GuidePanel>> = {}) =>
  renderToStaticMarkup(
    <GuidePanel
      entries={GUIDE_ENTRIES}
      page={GUIDE_ENTRIES.find(({ id }) => id === 'page-calendar')!}
      clientId={null}
      path="/dashboard/social/calendar"
      language="en"
      words={words}
      titleId="t"
      noteOf={() => null}
      onLanguage={nothing}
      onGo={nothing}
      onTour={nothing}
      onClose={nothing}
      {...over}
    />
  );

const ask = (clientId: string | null, status?: object) =>
  renderToStaticMarkup(
    <SWRConfig value={{ fallback: clientId && status ? { [guideUrl(clientId)]: status } : {} }}>
      <GuideAsk
        clientId={clientId}
        question="how do i start"
        path="/"
        language="en"
        words={words}
        onBusy={nothing}
        onAnswer={nothing}
        onHowToKey={nothing}
      />
    </SWRConfig>
  );

describe('panel', () => {
  it('says what the open page is for and offers questions about it', () => {
    const html = panel();
    expect(html).toContain('On this page: Calendar');
    expect(html).toContain('How do I schedule a post?');
    expect(html).toContain('never posts, sends, deletes or changes anything');
  });

  it('speaks Hinglish', () => {
    const html = panel({ language: 'hi', words: GUIDE_WORDS.hi });
    expect(html).toContain('Is page par: Calendar');
    expect(html).toContain('Post schedule kaise karein?');
  });

  it('works on a page it does not know', () => {
    const html = panel({ page: null });
    expect(html).not.toContain('On this page');
    expect(html).toContain('How do I add a new client?');
  });
});

describe('answer', () => {
  it('says which right is missing', () => {
    const html = renderToStaticMarkup(
      <GuideAnswerItem
        entry={entry}
        language="en"
        words={words}
        note={words.needsDraft}
        isOpen
        onToggle={nothing}
        onGo={nothing}
      />
    );
    expect(html).toContain('You need the “Draft posts” right');
  });

  it('has its steps and one link to a page of the app', () => {
    const html = renderToStaticMarkup(
      <GuideAnswerItem
        entry={entry}
        language="en"
        words={words}
        isOpen
        onToggle={nothing}
        onGo={nothing}
      />
    );
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain('href="/dashboard/social/calendar"');
    expect(html).toContain('Open Calendar');
    expect(html).toContain('aria-expanded="true"');
  });
});

describe('free question', () => {
  it('says its cost below the button', () => {
    const html = ask('c1', { aiReady: true, askUsd: 0.0042, clientKey: true });
    expect(html).toContain('Ask Disha');
    expect(html).toContain('About $0.004, on the client’s own AI key.');
    const shared = ask('c1', { aiReady: true, askUsd: 0.0042, clientKey: false });
    expect(shared).toContain('on the AI key of your workspace.');
  });

  it('has no button without a client or a key, and says why', () => {
    expect(ask(null)).toContain('pick one client');
    expect(ask(null)).not.toContain('Ask Disha');
    const html = ask('c1', { aiReady: false, askUsd: 0, clientKey: false });
    expect(html).toContain('need an AI key');
    expect(html).not.toContain('Ask Disha');
  });
});

describe('cards on the page', () => {
  const stops = guideTourStops(GUIDE_ENTRIES);
  const card = {
    language: 'en',
    lang: 'en',
    words,
    isHigh: false,
    isAside: false,
    onClose: nothing,
  } as const;
  const tour = (step: number) =>
    renderToStaticMarkup(
      <TourCard
        {...card}
        stops={stops}
        step={step}
        isMenuOpen={false}
        onMenu={nothing}
        onStep={nothing}
      />
    );

  it('lead through the tour with Back, Next and Stop', () => {
    expect(tour(0)).toContain('Home (1 of 8)');
    expect(tour(0)).not.toContain('>Back<');
    expect(tour(3)).toContain('In the menu: Social, Calendar');
    expect(tour(3)).toContain('>Back<');
    expect(tour(7)).toContain('>Finish<');
  });

  it('keep the steps of an answer on the page', () => {
    const html = renderToStaticMarkup(<StepsCard {...card} entry={entry} />);
    expect(html).toContain('Set the date and time.');
    expect(html).toContain('>Done<');
    expect(html).toContain('aria-label="Fold"');
    expect(html).toContain('data-guide-card="open"');
    expect(html.match(/aria-current="step"/g)).toHaveLength(1);
  });
});
