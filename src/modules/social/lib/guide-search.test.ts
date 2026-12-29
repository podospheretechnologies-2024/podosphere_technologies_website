import { describe, expect, it } from 'vitest';
import { GUIDE_ENTRIES, visibleGuideEntries } from '../config/guide';
import { buildGuideIndex, editDistance, searchGuide } from './guide-search';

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
