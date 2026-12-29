import { GUIDE_NAME } from '../config/guide';
import type { GuideLanguage } from '../types/guide';

/** The guide's own words on the screen. */
const EN = {
  open: `Open ${GUIDE_NAME}, your guide`,
  panel: `${GUIDE_NAME}, your guide`,
  close: 'Close',
  language: 'Language',
  ask: 'What do you want to do?',
  askHint: 'For example: schedule a post',
  clear: 'Clear',
  onThisPage: 'On this page',
  questions: 'People ask',
  tour: 'Show me around',
  go: (place: string) => `Open ${place}`,
  answers: (count: number) => (count === 1 ? '1 answer' : `${count} answers`),
  noAnswers: 'Nothing in the list fits. Try other words.',
  askAi: `Ask ${GUIDE_NAME}`,
  thinking: `${GUIDE_NAME} is looking…`,
  cost: (usd: string) => `Asks the AI once. About ${usd} on this client’s AI key.`,
  needsClient: 'This list is free. To ask in your own words, pick one client at the top first.',
  needsKey: 'This list is free. Free questions in your own words need an AI key for this client.',
  howToKey: 'How to add a key',
  aiSays: 'Written by AI from the list',
  aiLost: `${GUIDE_NAME} did not find an answer to this. These are the nearest:`,
  linksOnly: `${GUIDE_NAME} only shows the way. It has links and never posts, sends, deletes or changes anything.`,
  stop: 'Stop',
  back: 'Back',
  next: 'Next',
  finish: 'Finish',
  done: 'Done',
  stopOf: (at: number, count: number) => `${at} of ${count}`,
  inMenu: (path: string) => `In the menu: ${path}`,
  showMenu: 'Show it in the menu',
  hideMenu: 'Hide the menu',
  steps: 'Steps to follow',
  tourCard: 'Tour of Podo Social',
};

export type GuideWords = typeof EN;

const HI: GuideWords = {
  open: `${GUIDE_NAME} kholein, aapki guide`,
  panel: `${GUIDE_NAME}, aapki guide`,
  close: 'Band karein',
  language: 'Bhasha',
  ask: 'Aap kya karna chahte hain?',
  askHint: 'Jaise: post schedule kaise karu',
  clear: 'Saaf karein',
  onThisPage: 'Is page par',
  questions: 'Log yeh puchte hain',
  tour: 'Mujhe app dikhayein',
  go: (place) => `${place} kholein`,
  answers: (count) => `${count} jawab`,
  noAnswers: 'List mein aisa kuch nahi mila. Doosre words likhkar dekhein.',
  askAi: `${GUIDE_NAME} se puchein`,
  thinking: `${GUIDE_NAME} dhoondh rahi hai…`,
  cost: (usd) => `AI se ek baar puchta hai. Is client ki AI key par lagbhag ${usd}.`,
  needsClient: 'Yeh list free hai. Apne words mein puchne ke liye pehle upar se ek client chunein.',
  needsKey: 'Yeh list free hai. Apne words mein puchne ke liye is client ki AI key chahiye.',
  howToKey: 'Key kaise jodein',
  aiSays: 'AI ne list se likha hai',
  aiLost: `${GUIDE_NAME} ko iska jawab nahi mila. Sabse kareeb yeh hain:`,
  linksOnly: `${GUIDE_NAME} sirf raasta dikhati hai. Isme links hain, yeh kuch post, send, delete ya change nahi karti.`,
  stop: 'Rokein',
  back: 'Peeche',
  next: 'Aage',
  finish: 'Khatam',
  done: 'Ho gaya',
  stopOf: (at, count) => `${count} mein se ${at}`,
  inMenu: (path) => `Menu mein: ${path}`,
  showMenu: 'Menu mein dikhayein',
  hideMenu: 'Menu band karein',
  steps: 'Yeh steps karein',
  tourCard: 'Podo Social ka tour',
};

export const GUIDE_WORDS: Record<GuideLanguage, GuideWords> = { en: EN, hi: HI };

/** Hinglish is Hindi in Latin letters, so that a screen reader does not read it as English. */
export const GUIDE_LANG_TAG: Record<GuideLanguage, string> = { en: 'en', hi: 'hi-Latn' };
