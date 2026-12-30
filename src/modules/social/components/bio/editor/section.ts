import type { BioDraft } from './bio-draft';

/** What changes; as a function for a change that was waited for, when the draft moved on. */
export type DraftPatch = Partial<BioDraft> | ((draft: BioDraft) => Partial<BioDraft>);

export interface SectionProps {
  draft: BioDraft;
  set: (patch: DraftPatch) => void;
}

/** For the parts that pick something of one client. */
export interface PickSectionProps extends SectionProps {
  /** Prices are judged by this moment, so a preview does not change while somebody types. */
  now: number;
  /** One client is on screen; under "All clients" there is no store to pick from. */
  oneClient: boolean;
}
