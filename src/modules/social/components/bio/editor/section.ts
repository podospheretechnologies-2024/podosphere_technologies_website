import type { BioDraft } from './bio-draft';

export interface SectionProps {
  draft: BioDraft;
  set: (patch: Partial<BioDraft>) => void;
}

/** For the parts that pick something of one client. */
export interface PickSectionProps extends SectionProps {
  /** Prices are judged by this moment, so a preview does not change while somebody types. */
  now: number;
  /** One client is on screen; under "All clients" there is no store to pick from. */
  oneClient: boolean;
}
