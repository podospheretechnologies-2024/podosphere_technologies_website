import {
  WAITING_DAYS,
  type CreatorStage,
  type DeliverableStatus,
  type Disclosure,
} from '../config/creators';
import type { WaitingItem } from '../types/creators';

/** Days are YYYY-MM-DD in the client's time zone. */
interface WaitingCollab {
  stage: CreatorStage;
  stageSince: string;
  deliverables: readonly {
    status: DeliverableStatus;
    statusSince: string;
    dueDate: string | null;
    disclosure: Disclosure;
  }[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const daysFrom = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/** What somebody has to chase in this collaboration. Nothing once it is closed. */
export function waitingOf(
  { stage, stageSince, deliverables }: WaitingCollab,
  today: string
): WaitingItem[] {
  if (stage === 'closed') return [];
  const items: WaitingItem[] = [];
  const inStage = daysFrom(stageSince, today);
  const isHere = deliverables.some((row) => row.status !== 'due');

  if (stage === 'agreed' && inStage >= WAITING_DAYS.agreed) {
    items.push({ kind: 'product_not_sent', days: inStage, count: 1 });
  }
  if (stage === 'product_sent' && !isHere && inStage >= WAITING_DAYS.productSent) {
    items.push({ kind: 'nothing_received', days: inStage, count: 1 });
  }

  const late = deliverables.flatMap((row) =>
    row.status === 'due' && row.dueDate && row.dueDate < today ? [daysFrom(row.dueDate, today)] : []
  );
  if (late.length) items.push({ kind: 'past_due', days: Math.max(...late), count: late.length });

  const unposted = deliverables
    .filter((row) => row.status === 'received')
    .map((row) => daysFrom(row.statusSince, today));
  // Nobody listed the deliverables: the stage is all there is to go by.
  if (stage === 'content_received' && deliverables.length === 0) unposted.push(inStage);
  const stuck = unposted.filter((days) => days >= WAITING_DAYS.received);
  if (stuck.length) {
    items.push({ kind: 'not_posted', days: Math.max(...stuck), count: stuck.length });
  }

  const unlabelled = deliverables.filter(
    (row) => row.status === 'posted' && row.disclosure === 'missing'
  );
  if (unlabelled.length) {
    items.push({ kind: 'label_missing', days: null, count: unlabelled.length });
  }
  return items;
}
