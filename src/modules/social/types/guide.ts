export type GuideLanguage = 'en' | 'hi';

/** `hi` is Hinglish: Hindi in Latin letters. Names of buttons stay as they stand on the screen. */
export type GuideText = Record<GuideLanguage, string>;

export interface GuideEntry {
  id: string;
  /** Key of the menu item (config/app-nav). Who may not see it, does not see this entry. */
  nav: string;
  href: string;
  /** Name of a tab, when the entry opens another place than the menu item itself. */
  place?: string;
  /** For things only an owner or admin can open. */
  adminOnly?: boolean;
  /** Tells what a whole page is for; its steps are the main things to do there. */
  isPage?: boolean;
  /** As a person would ask it. */
  title: GuideText;
  /** Other words people type, in any language. "|" splits phrases. */
  words: string;
  /** One short sentence. */
  answer: GuideText;
  /** 1 to 4. */
  steps: Record<GuideLanguage, string[]>;
}

/** What the server tells the panel before a free question is asked. */
export interface GuideStatus {
  /** A client is picked and an AI key is there. */
  aiReady: boolean;
  /** Estimate for one free question, in US dollars. 0 when `aiReady` is off. */
  askUsd: number;
  /** False: the key of the workspace pays. */
  clientKey: boolean;
}

export interface GuideAnswer {
  found: boolean;
  /** Empty when the text did not pass the checks; the entries then speak for themselves. */
  text: string;
  entryIds: string[];
}
