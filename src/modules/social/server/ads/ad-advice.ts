/**
 * Rule-based ad suggestions in plain Hinglish. Pure: no I/O, no AI, and nothing here (or in
 * `ad-advice.service.ts`) can change a budget or pause an ad. A person reads it and decides.
 *
 * Everything is judged per campaign, never per ad set: Meta spends a campaign's budget on the
 * cheapest next result, so one ad set with a higher average cost is not a reason to cut it.
 */
import { daysBetween, shiftDay } from '../growth/growth-metrics';

/** A campaign younger than this (days since its first spend) is left alone. */
export const MIN_DAYS_RUNNING = 4;
/** Fewer results than this is a small sample... */
export const MIN_RESULTS = 5;
/** ...unless the campaign already spent this many times the target cost of one result. */
export const ENOUGH_SPEND_X = 3;
/** Cost up to 80% of target: good enough to grow. */
export const GOOD_COST_RATIO = 0.8;
/** Cost up to 120% of target: fine, leave it. */
export const OK_COST_RATIO = 1.2;
/** Cost from 200% of target: needs fixing. Between 120% and 200% it is only watched. */
export const BAD_COST_RATIO = 2;
/** Largest budget step to suggest at one time. A bigger jump can restart Meta's learning. */
export const BUDGET_STEP = 0.2;
/** Below this share of the daily budget actually spent, a bigger budget would change nothing. */
export const BUDGET_USED_SHARE = 0.5;

const WINDOW_DAYS = 7;

export type AdVerdict = 'scale' | 'keep' | 'watch' | 'fix' | 'wait';
export type AdLearning = 'LEARNING' | 'SUCCESS' | 'FAIL';
type AdKind = 'lead' | 'sales' | 'other';

export interface AdAdviceWindow {
  spend: number;
  leads: number;
  purchases: number;
  purchaseValue: number;
  clicks: number;
  impressions: number;
  /** Average daily frequency (Meta gives no exact 7-day figure per stored day). */
  frequency: number | null;
}

export interface AdAdviceCampaign {
  id: string;
  name: string;
  objective: string | null;
  /** In whole currency units (rupees, not paise). Null when the budget is not on the campaign. */
  dailyBudget: number | null;
  /** YYYY-MM-DD, null when it never spent. */
  firstSpendDate: string | null;
  /** The 7 full days before today, and the 7 before those. */
  last7: AdAdviceWindow;
  prev7: AdAdviceWindow;
  /** Learning state of the ACTIVE ad sets, as far as Meta told us. */
  learning: AdLearning[];
}

export interface AdAdviceInput {
  /** Account-local day, YYYY-MM-DD. */
  today: string;
  currency: string;
  targetCpl: number | null;
  targetRoas: number | null;
  /** ACTIVE campaigns only. */
  campaigns: AdAdviceCampaign[];
}

export interface AdAdviceItem {
  id: string;
  name: string;
  /** Null: no judgement possible, `line` says what is missing. */
  verdict: AdVerdict | null;
  line: string;
  /** The numbers behind the line, ready to show. */
  facts: string[];
  reasons: {
    spend: number;
    results: number | null;
    costPerResult: number | null;
    /** Target cost of one result (for sales: average order value ÷ target ROAS). */
    targetCost: number | null;
    /** Cost ÷ target, 1 = on target, lower is better. */
    costRatio: number | null;
    roas: number | null;
    previousCostPerResult: number | null;
    dailyBudget: number | null;
    daysRunning: number | null;
    frequency: number | null;
  };
}

export interface AdAdvice {
  period: { from: string; to: string };
  topLine: string;
  /** Campaign ids. */
  best: string | null;
  weakest: string | null;
  items: AdAdviceItem[];
  /** Active campaigns that spent nothing in the period, left out of `items`. */
  idleCount: number;
}

const safe = (n: number | null | undefined): number => (n != null && Number.isFinite(n) && n > 0 ? n : 0);
const divide = (a: number, b: number): number | null => (b > 0 && Number.isFinite(a / b) ? a / b : null);
const round = (n: number, digits = 2): number => Math.round(n * 10 ** digits) / 10 ** digits;
const roundOrNull = (n: number | null): number | null => (n == null ? null : round(n));

export function adMoney(value: number, currency: string): string {
  // Small amounts keep their decimals ($1.35), bigger ones are easier to read without.
  const whole = Math.abs(value) >= 100 || Number.isInteger(round(value));
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      ...(whole ? { maximumFractionDigits: 0 } : {}),
    }).format(value);
  } catch {
    return `${currency} ${round(value, whole ? 0 : 2).toLocaleString('en-IN')}`.trim();
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-12-24" → "24 Dec". */
export function shortDay(day: string): string {
  return `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1] ?? ''}`.trim();
}

function kindOf(objective: string | null): AdKind {
  const value = (objective ?? '').toUpperCase();
  if (value.includes('LEAD')) return 'lead';
  if (/SALES|CONVERSIONS/.test(value)) return 'sales';
  return 'other';
}

interface Judged {
  campaign: AdAdviceCampaign;
  kind: AdKind;
  item: AdAdviceItem;
  /** "10 leads, ₹108 per lead" */
  headline: string;
  /** Has a target comparison that is not a "wait". */
  compared: boolean;
  /** Good, and a bigger budget would actually be used. */
  canTakeBudget: boolean;
}

export function buildAdAdvice(input: AdAdviceInput): AdAdvice {
  const { today, currency } = input;
  const cash = (n: number) => adMoney(n, currency);
  const period = { from: shiftDay(today, -WINDOW_DAYS), to: shiftDay(today, -1) };
  const running = input.campaigns.filter(
    (c) => safe(c.last7.spend) > 0 || (c.firstSpendDate != null && c.firstSpendDate >= period.from)
  );
  const judged = running.map((c) => judge(c, input, cash));

  const compared = judged
    .filter((j) => j.compared)
    .sort((a, b) => costOrder(a) - costOrder(b) || b.item.reasons.spend - a.item.reasons.spend);
  const best = compared.find((j) => j.item.verdict === 'scale' || j.item.verdict === 'keep') ?? null;
  const weakest = [...compared].reverse().find((j) => j.item.verdict === 'fix' || j.item.verdict === 'watch') ?? null;

  if (best && compared.length > 1) best.item.line = `Sabse achha yahi hai. ${best.item.line}`;
  const moves: { from: Judged; to: Judged }[] = [];
  for (const from of compared.filter((j) => j.item.verdict === 'fix')) {
    // Leads and sales are different goals, so money only moves between campaigns of one kind.
    const to = compared.find((j) => j.canTakeBudget && j.kind === from.kind);
    if (to) moves.push({ from, to });
    from.item.line += to
      ? ` Iska thoda budget "${to.campaign.name}" mein daalein, wahan ${to.kind === 'lead' ? 'lead' : 'sale'} sasti pad rahi hai.`
      : ` Budget badhane se pehle iska ad, audience aur ${from.kind === 'lead' ? 'form' : 'landing page'} check karein.`;
  }

  return {
    period,
    topLine: topLine(judged, best, weakest, moves),
    best: best?.campaign.id ?? null,
    weakest: weakest?.campaign.id ?? null,
    items: judged.map((j) => j.item),
    idleCount: input.campaigns.length - running.length,
  };
}

/** Zero results is the worst cost there is. */
const costOrder = (j: Judged): number => j.item.reasons.costRatio ?? Number.MAX_SAFE_INTEGER;

function judge(c: AdAdviceCampaign, input: AdAdviceInput, cash: (n: number) => string): Judged {
  const kind = kindOf(c.objective);
  const spend = safe(c.last7.spend);
  const value = safe(c.last7.purchaseValue);
  const results = kind === 'lead' ? safe(c.last7.leads) : kind === 'sales' ? safe(c.last7.purchases) : null;
  const previous = kind === 'lead' ? safe(c.prev7.leads) : kind === 'sales' ? safe(c.prev7.purchases) : 0;
  const cost = results ? divide(spend, results) : null;
  const previousCost = divide(safe(c.prev7.spend), previous);
  const targetRoas = safe(input.targetRoas);
  const roas = kind === 'sales' && value ? divide(value, spend) : null;
  // ROAS under target and cost per sale over target are the same thing, so both kinds share the rules.
  const target =
    kind === 'lead'
      ? safe(input.targetCpl) || null
      : kind === 'sales' && results && value && targetRoas
        ? divide(value / results, targetRoas)
        : null;
  const ratio = cost != null && target ? round(cost / target, 4) : null;
  const daysRunning = c.firstSpendDate ? Math.max(0, daysBetween(c.firstSpendDate, input.today).length - 1) : null;
  const budget = safe(c.dailyBudget) || null;
  const frequency = safe(c.last7.frequency) || null;

  const one = kind === 'sales' ? 'purchase' : 'lead';
  const amount = `${results ?? 0} ${results === 1 ? one : `${one}s`}`;
  const headline =
    kind === 'other'
      ? `${cash(spend)} kharch, ${safe(c.last7.clicks)} clicks`
      : cost == null
        ? `${cash(spend)} kharch, 0 ${one}s`
        : roas != null
          ? `${amount}, ${cash(1)} kharch par ${cash(roas)} ki sale`
          : `${amount}, ${cash(cost)} per ${one}`;

  const facts = [`Kharch ${cash(spend)}`];
  if (results != null) facts.push(`${kind === 'sales' ? 'Purchases' : 'Leads'} ${results}`);
  if (cost != null) facts.push(`${cash(cost)} per ${one}`);
  if (roas != null) facts.push(`${cash(1)} par ${cash(roas)} ki sale`);
  if (kind === 'lead' && target) facts.push(`Target ${cash(target)}`);
  if (kind === 'sales' && targetRoas) facts.push(`Target ${cash(1)} par ${cash(targetRoas)}`);
  if (kind === 'other') facts.push(`Clicks ${safe(c.last7.clicks)}`);
  if (previousCost != null) facts.push(`Usse pehle ke 7 din ${cash(previousCost)} per ${one}`);
  if (frequency) facts.push(`Ek din mein ek insaan ko lagbhag ${round(frequency, 1)} baar dikha`);
  if (budget) facts.push(`Roz ka budget ${cash(budget)}`);

  // Only days with a chance to spend count, so a new campaign is not called under-spent.
  const activeDays = Math.min(WINDOW_DAYS, Math.max(1, daysRunning ?? WINDOW_DAYS));
  const usesBudget = budget == null || spend / activeDays >= budget * BUDGET_USED_SHARE;

  const done = (verdict: AdVerdict | null, text: string): Judged => ({
    campaign: c,
    kind,
    headline,
    compared: verdict != null && verdict !== 'wait',
    canTakeBudget: verdict === 'scale' && usesBudget,
    item: {
      id: c.id,
      name: c.name,
      verdict,
      line: `${headline}. ${text}`,
      facts,
      reasons: {
        spend: round(spend),
        results,
        costPerResult: roundOrNull(cost),
        targetCost: roundOrNull(target),
        costRatio: ratio == null ? null : round(ratio),
        roas: roundOrNull(roas),
        previousCostPerResult: roundOrNull(previousCost),
        dailyBudget: budget,
        daysRunning,
        frequency: roundOrNull(frequency),
      },
    },
  });

  if (kind === 'other')
    return done(
      null,
      c.objective
        ? 'Is campaign ka goal leads ya sales nahi hai, isliye ise target se nahi parkha gaya.'
        : 'Meta se is campaign ka goal nahi mila, isliye ise target se nahi parkha gaya.'
    );

  // ---- wait ----
  if (c.learning.includes('LEARNING'))
    return done(
      'wait',
      'Meta abhi seekh raha hai ki yeh ad kise dikhana hai. Abhi badlav na karein, warna seekhna phir se shuru ho sakta hai.'
    );
  if (daysRunning != null && daysRunning < MIN_DAYS_RUNNING)
    return done(
      'wait',
      `${shortDay(c.firstSpendDate!)} ko hi shuru hua hai. Kam se kam ${MIN_DAYS_RUNNING - daysRunning} din aur chalne dein, tab tak badlav na karein.`
    );

  // Meta gave up learning: a setup hint, never a verdict by itself.
  const hint = c.learning.includes('FAIL')
    ? ' Meta ko seekhne layak results nahi mil rahe, isliye ad sets kam karke ya audience badi karke dekhein.'
    : '';

  if (!target) {
    const missing =
      kind === 'lead'
        ? 'Ek lead ka target set nahi hai. Growth desk ke Setup mein target daalein, tab sujhav milega.'
        : !results
          ? 'Meta mein koi purchase nahi dikhi, isliye sale ka hisaab nahi ban sakta. Website par Meta pixel ka purchase event check karein.'
          : !value
            ? 'Purchases ki keemat Meta mein nahi aa rahi, isliye sale ka hisaab nahi ban sakta. Pixel mein purchase value check karein.'
            : 'Sale ka target (ROAS) set nahi hai. Growth desk ke Setup mein target daalein, tab sujhav milega.';
    return done(null, missing + hint);
  }

  const count = results ?? 0;
  if (count < MIN_RESULTS && spend < target * ENOUGH_SPEND_X)
    return done('wait', `Faisla karne ke liye data abhi kam hai. Aise hi chalne dein aur kuch din baad dekhein.${hint}`);

  // ---- judged ----
  const targetText = kind === 'lead' ? cash(target) : `${cash(1)} par ${cash(targetRoas)}`;
  if (ratio == null)
    return done('fix', `Target ${targetText} ke hisaab se itne kharch mein ${Math.floor(spend / target)} leads aani chahiye thi.${hint}`);
  if (ratio >= BAD_COST_RATIO)
    return done('fix', `Ek ${one} target se ${round(ratio, 1)} guna mehngi pad rahi hai (target ${targetText}).${hint}`);
  if (ratio > OK_COST_RATIO)
    return done('watch', `Ek ${one} target se mehngi pad rahi hai (target ${targetText}). Abhi budget na badhayein, 3 se 4 din aur nazar rakhein.${hint}`);
  if (ratio > GOOD_COST_RATIO)
    return done('keep', `Target ${targetText} ke aas paas hai. Jaise chal raha hai waise hi chalne dein.${hint}`);
  if (count < MIN_RESULTS)
    return done('keep', `Target ${targetText} se behtar hai, par abhi sirf ${amount} hain. Budget badhane se pehle thode aur results aane dein.${hint}`);

  const better = `Target ${targetText} se behtar hai.`;
  if (!usesBudget)
    return done('scale', `${better} Roz ka budget ${cash(budget!)} poora kharch nahi ho raha, isliye abhi budget badhane ki zaroorat nahi.${hint}`);
  const step = budget
    ? `(${cash(budget)} se ${cash(nextBudget(budget))} roz), phir 3 se 4 din dekhein.`
    : 'aur phir 3 se 4 din dekhein. Campaign par roz ka budget nahi hai, use ad set mein dekhein.';
  return done('scale', `${better} Budget badhana ho to ek baar mein ${BUDGET_STEP * 100}% tak hi badhayein ${step}${hint}`);
}

/** One step up, rounded down so it is never more than BUDGET_STEP. */
function nextBudget(budget: number): number {
  const next = round(budget * (1 + BUDGET_STEP));
  return next >= 100 ? Math.floor(next) : next;
}

const MAX_NAMES = 3;
function names(list: Judged[]): string {
  const shown = list.slice(0, MAX_NAMES).map((j) => `"${j.campaign.name}"`);
  if (list.length > MAX_NAMES) return `${shown.join(', ')} aur ${list.length - MAX_NAMES} doosre campaigns`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} aur ${shown.at(-1)}` : (shown[0] ?? '');
}

function topLine(judged: Judged[], best: Judged | null, weakest: Judged | null, moves: { from: Judged; to: Judged }[]): string {
  if (!judged.length) return 'Pichhle 7 din mein kisi active campaign par kharcha nahi hua.';
  const waiting = judged.filter((j) => j.item.verdict === 'wait');
  const parts: string[] = [];
  if (best) parts.push(`Sabse achha "${best.campaign.name}": ${best.headline}.`);
  if (weakest) parts.push(`${best ? 'Sabse kamzor' : 'Is par dhyan dein,'} "${weakest.campaign.name}": ${weakest.headline}.`);

  const steps: string[] = [];
  if (moves.length) {
    const to = moves[0]!.to;
    steps.push(
      `${names(moves.filter((m) => m.to === to).map((m) => m.from))} ka thoda budget "${to.campaign.name}" mein daalein, par uska budget ek baar mein ${BUDGET_STEP * 100}% se zyada na badhayein`
    );
  } else if (weakest?.item.verdict === 'fix') steps.push(`"${weakest.campaign.name}" ko pehle theek karein`);
  else if (best?.canTakeBudget) steps.push(`"${best.campaign.name}" ka budget ek baar mein ${BUDGET_STEP * 100}% tak badhakar dekhein`);
  if (waiting.length) steps.push(`${names(waiting)} ko abhi waise hi chalne dein`);
  if (steps.length) parts.push(`Sujhav: ${steps.join('. ')}.`);
  else if (best || weakest) parts.push('Abhi kisi badlav ki zaroorat nahi, nazar rakhein.');
  else parts.push('Abhi pakka sujhav nahi ban raha, wajah har campaign ke saath likhi hai.');
  return parts.join(' ');
}
