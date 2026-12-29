import { describe, expect, it } from 'vitest';
import { GUIDE_ENTRIES, visibleGuideEntries } from '../config/guide';
import { buildGuideIndex, editDistance, findGuide, searchGuide } from './guide-search';

const index = buildGuideIndex(GUIDE_ENTRIES);
const ids = (question: string, limit?: number) =>
  searchGuide(index, question, limit).map(({ id }) => id);

describe('searchGuide', () => {
  /** What was typed, and the entries that are a right first answer. */
  const QUESTIONS: [question: string, ...right: string[]][] = [
    ['how do i schedule a post', 'schedule-post'],
    ['post kaise schedule karu', 'schedule-post'],
    ['post kese shedule kre', 'schedule-post'],
    ['पोस्ट शेड्यूल कैसे करें', 'schedule-post'],
    ['competitor kaha add kare', 'add-competitor'],
    ['compititor kaha jodna hai', 'add-competitor'],
    ['कॉम्पिटिटर कहां जोड़ें', 'add-competitor'],
    ['mere drafts kaha gaye', 'find-drafts'],
    ['draft', 'find-drafts'],
    ['instagram connect kaise kare', 'connect-instagram'],
    ['insta account kaise jodu', 'connect-instagram'],
    ['reconnect needed aa raha hai', 'reconnect-account'],
    ['instagram disconnect ho gaya', 'reconnect-account'],
    ['client ko approval ke liye bhejna hai', 'send-for-approval'],
    ['क्लाइंट को अप्रूवल के लिए कैसे भेजें', 'send-for-approval'],
    ['reel upload karni hai', 'upload-reel'],
    ['रील कैसे अपलोड करें', 'upload-reel'],
    ['video me gaana kaise dale', 'music-subtitles'],
    ['add subtitles to my reel', 'music-subtitles'],
    ['ai se caption likhwana hai', 'caption-ai'],
    ['naya client add karna hai', 'add-client'],
    ['client ka login kaise banaye', 'client-login'],
    ['send password to client', 'client-login'],
    ['team member ko kaise add kare', 'invite-member'],
    ['staff ko permission dena hai', 'member-rights'],
    ['comment ka jawab kaise de', 'inbox-reply'],
    ['comment par auto reply', 'auto-reply'],
    ['whatsapp broadcast kaise bheje', 'whatsapp-broadcast'],
    ['watsapp number connect', 'whatsapp-connect'],
    ['leads kaha dikhegi', 'work-leads', 'page-leads'],
    ['ads ka kharcha kitna hua', 'ads-numbers'],
    ['roz ki report kaise banaye', 'daily-weekly-report'],
    ['15 din ki report', 'daily-weekly-report'],
    ['monthly report client ko bhejni hai', 'monthly-pdf'],
    ['trending reels dekhna hai', 'follow-reels', 'page-trends'],
    ['trends', 'page-trends'],
    ['influencer add', 'add-creator'],
    ['bio link banana hai', 'make-bio-page'],
    ['product ka post banana hai', 'make-product-post'],
    ['google review qr code', 'review-card'],
    ['shopify store connect karna hai', 'shopify-connect'],
    ['website par kitne log aaye', 'page-website'],
    ['gst invoice', 'page-billing'],
    ['gemini api key kaha dale', 'ai-key'],
    ['ai ka kharcha', 'ai-cost'],
    ['dark mode band karo', 'theme'],
    ['logout', 'log-out'],
    ['log out kaise kare', 'log-out'],
    ['post fail ho gaya', 'failed-post'],
    ['post nahi gaya kyu', 'failed-post'],
    ['best time to post', 'best-time'],
    ['reel breakdown', 'page-research-reels'],
    ['brand kit bharna hai', 'brand-kit'],
    ['agle hafte ka plan ai se', 'weekly-plan'],
    ['pdf client ko bhejna', 'documents'],
    ['excel se posts dalne hai', 'import-csv'],
    ['har hafte same post', 'repeat-post'],
  ];

  it.each(QUESTIONS)('finds the answer for "%s"', (question, ...right) => {
    expect(right).toContain(ids(question)[0]);
  });

  it('finds something while a word is still being typed', () => {
    expect(ids('compet')).toContain('add-competitor');
    expect(ids('sched')[0]).toBe('schedule-post');
    expect(ids('broad')[0]).toBe('whatsapp-broadcast');
  });

  it('says nothing about things that are not in the app', () => {
    expect(ids('')).toEqual([]);
    expect(ids('kaise kare')).toEqual([]);
    expect(ids('???')).toEqual([]);
    expect(ids('pizza recipe tomato')).toEqual([]);
    expect(ids('xyzzy qwert')).toEqual([]);
  });

  it('gives no more than asked for', () => {
    expect(ids('post', 3).length).toBeLessThanOrEqual(3);
  });

  it('takes a very long question without trouble', () => {
    expect(ids(`${'bahut zaroori '.repeat(20)} post schedule karna hai`)[0]).toBe('schedule-post');
  });

  it('finds only what it was given', () => {
    const member = buildGuideIndex(visibleGuideEntries('MEMBER', false));
    const found = searchGuide(member, 'team member invite', 20).map(({ id }) => id);
    expect(found).not.toContain('invite-member');
    expect(searchGuide(member, 'google ads', 20).map(({ nav }) => nav)).not.toContain('google-ads');
  });
});

describe('findGuide', () => {
  /** Asked like this by the people who use the app. The first answer opens by itself. */
  const ANSWERS: [question: string, id: string][] = [
    ['where do I add client data', 'client-data'],
    ['client ka data kaha dalu', 'client-data'],
    ['client ka data kahan daalein', 'client-data'],
    ['client ki file upload', 'client-data'],
    ['content calendar', 'page-research-calendar-ideas'],
    ['content calendar kaise banau', 'page-research-calendar-ideas'],
    ['ai se calendar banao', 'page-research-calendar-ideas'],
    ['competitor kaise add kare', 'add-competitor'],
    ['add a competitor', 'add-competitor'],
    ['reel breakdown kaise kare', 'page-research-reels'],
    ['reel kaise banau aisi', 'reel-like-this'],
    ['how do i make a reel like this', 'reel-like-this'],
    ['reel upload karni hai', 'upload-reel'],
    ['report download', 'monthly-pdf'],
    ['report download kaise kare', 'monthly-pdf'],
    ['research report kaise banau', 'page-research-report'],
    ['post schedule kaise karu', 'schedule-post'],
    ['post schedule', 'schedule-post'],
    ['website kaise chalau', 'use-app'],
    ['how do i use this app', 'use-app'],
    ['client delete kaise kare', 'delete-client'],
    ['delete a client', 'delete-client'],
    ['team member ko nikalna hai', 'remove-member'],
    ['remove a team member', 'remove-member'],
    ['mera password bhul gaya', 'own-password'],
    ['change my password', 'own-password'],
    ['plan upgrade karna hai', 'change-plan'],
    ['subscription cancel kaise kare', 'change-plan'],
    ['account se bahar', 'log-out'],
    ['post delete karna hai', 'change-post'],
    ['ads data', 'ads-numbers'],
  ];

  it.each(ANSWERS)('is sure about "%s"', (question, id) => {
    const { entries, fits } = findGuide(index, question);
    expect(entries[0].id).toBe(id);
    expect(fits).toBe(true);
  });

  it('leads to Research, client data', () => {
    expect(findGuide(index, 'client ka data kaha dalu').entries[0].href).toBe(
      '/dashboard/social/research?tab=data'
    );
  });

  it.each([
    ['weather report', 'daily-weekly-report'],
    ['competitor hatana', 'add-competitor'],
    ['leads download', 'work-leads'],
    ['bio page delete', 'make-bio-page'],
    ['nikalna', 'delete-client'],
  ])('offers near ones for "%s" and does not say that one fits', (question, near) => {
    const { entries, fits } = findGuide(index, question);
    expect(fits).toBe(false);
    expect(entries.map(({ id }) => id)).toContain(near);
  });

  it('does not take "nikalna" for logging out', () => {
    expect(ids('nikalna')).not.toContain('log-out');
    expect(ids('team member ko nikalna hai')).not.toContain('log-out');
  });

  it('is not sure when there is nothing', () => {
    expect(findGuide(index, 'xyzzy qwert')).toEqual({ entries: [], fits: false });
  });
});

describe('editDistance', () => {
  it('counts a swap of two letters as one', () => {
    expect(editDistance('clinet', 'client', 2)).toBe(1);
    expect(editDistance('post', 'post', 1)).toBe(0);
    expect(editDistance('shedule', 'schedule', 1)).toBe(1);
  });
  it('stops at the limit', () => {
    expect(editDistance('calendar', 'whatsapp', 2)).toBe(3);
    expect(editDistance('a', 'abcdef', 2)).toBe(3);
  });
});
