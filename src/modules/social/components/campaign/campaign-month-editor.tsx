'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { cn } from '@/shared/lib/cn';
import {
  CAMPAIGN_FOCUS_MAX_LENGTH,
  CAMPAIGN_GOALS,
  type CampaignGoal,
} from '../../config/campaign-themes';
import {
  campaignMonthLabel,
  campaignOutlook,
  campaignProgress,
  changeCampaignTheme,
  suggestCampaignThemes,
  type CampaignThemeAction,
} from '../../lib/campaign-themes.client';
import type {
  CampaignMonth,
  CampaignThemeItem,
  CampaignThemeOption,
  CampaignThemesResponse,
} from '../../types/campaign-theme';
import { CampaignThemeFields } from './campaign-theme-fields';

interface CampaignMonthEditorProps {
  clientId: string;
  month: CampaignMonth;
  today: string;
  aiReady: boolean;
  aiImages: boolean;
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onChanged: (data: CampaignThemesResponse) => void;
}

/** Suggest, choose and edit for one month; once a theme is in use, its text and its drafts. */
export function CampaignMonthEditor(props: CampaignMonthEditorProps) {
  const { clientId, month, busy, onBusy, onChanged } = props;
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(label: string, request: () => Promise<CampaignThemesResponse>) {
    setWorking(label);
    setError(null);
    onBusy(true);
    try {
      onChanged(await request());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Something went wrong');
    } finally {
      onBusy(false);
      setWorking(null);
    }
  }
  const change = (label: string, id: string, action: CampaignThemeAction) =>
    void run(label, () => changeCampaignTheme(clientId, id, action));

  const { theme } = month;
  if (!theme && month.weeks.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        {campaignMonthLabel(month.month)} has no days left to plan. Pick the next month.
      </p>
    );
  }
  return (
    <div className="space-y-6">
      {error && (
        <div
          role="alert"
          className="border-danger/40 bg-danger/10 text-danger rounded-lg border p-3 text-sm"
        >
          {error}
        </div>
      )}
      {theme?.status === 'ACTIVE' && theme.chosen ? (
        <ThemeInUse
          month={month}
          theme={theme}
          chosen={theme.chosen}
          aiImages={props.aiImages}
          busy={busy}
          working={working}
          onChange={change}
        />
      ) : (
        <ThemeChooser
          month={month}
          theme={theme}
          today={props.today}
          aiReady={props.aiReady}
          busy={busy}
          working={working}
          onSuggest={(body) =>
            void run('suggest', () =>
              suggestCampaignThemes(clientId, { month: month.month, ...body })
            )
          }
          onChange={change}
        />
      )}
    </div>
  );
}

interface StepProps {
  month: CampaignMonth;
  busy: boolean;
  /** Name of the request that is running. */
  working: string | null;
  onChange: (label: string, id: string, action: CampaignThemeAction) => void;
}

function ThemeChooser({
  month,
  theme,
  today,
  aiReady,
  busy,
  working,
  onSuggest,
  onChange,
}: StepProps & {
  theme: CampaignThemeItem | null;
  today: string;
  aiReady: boolean;
  onSuggest: (body: { goal: CampaignGoal; focus: string; launchDate: string | null }) => void;
}) {
  const [goal, setGoal] = useState<CampaignGoal>(theme?.goal ?? 'LEADS');
  const [focus, setFocus] = useState(theme?.focus ?? '');
  const [launchDate, setLaunchDate] = useState(theme?.launchDate ?? '');
  const [picked, setPicked] = useState<number | null>(null);
  const [draft, setDraft] = useState<CampaignThemeOption | null>(null);
  const options = theme?.options ?? [];
  // The drafts are written from what is stored with the themes, not from what was typed since.
  const isOutdated =
    theme !== null &&
    (goal !== theme.goal ||
      focus.replace(/\s+/g, ' ').trim() !== theme.focus ||
      (goal === 'LAUNCH' && launchDate !== (theme.launchDate ?? '')));

  return (
    <>
      <section className="space-y-4">
        <div className="space-y-1.5">
          <h3 className="text-sm font-semibold">Goal of the month</h3>
          <SegmentedControl
            label="Goal of the month"
            options={CAMPAIGN_GOALS}
            value={goal}
            onChange={setGoal}
            disabled={busy}
          />
          <p className="text-muted-foreground text-xs">
            {CAMPAIGN_GOALS.find((item) => item.value === goal)?.description}
          </p>
        </div>
        <label className="block space-y-1.5">
          <span className="text-sm font-semibold">What to promote</span>
          <textarea
            value={focus}
            rows={3}
            maxLength={CAMPAIGN_FOCUS_MAX_LENGTH}
            disabled={busy}
            onChange={(event) => setFocus(event.target.value)}
            placeholder="For example: our store speed service for Shopify brands, from Rs 9,999, done in 7 days"
            className="border-border bg-surface placeholder:text-muted-foreground focus:border-primary w-full rounded-lg border px-3 py-2 text-sm transition outline-none"
          />
          <span className="text-muted-foreground flex justify-between gap-3 text-xs">
            <span>
              Write the real price, offer and dates here. The AI only uses facts from this text and
              the brand kit.
            </span>
            <span className="tabular-nums">
              {focus.length}/{CAMPAIGN_FOCUS_MAX_LENGTH}
            </span>
          </span>
        </label>
        {goal === 'LAUNCH' && (
          <label className="block space-y-1.5">
            <span className="text-sm font-semibold">Launch date (optional)</span>
            <Input
              type="date"
              value={launchDate}
              min={today}
              disabled={busy}
              onChange={(event) => setLaunchDate(event.target.value)}
              className="w-48"
            />
          </label>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant={options.length > 0 ? 'secondary' : 'primary'}
            disabled={busy || !focus.trim() || !aiReady}
            onClick={() => onSuggest({ goal, focus, launchDate: launchDate || null })}
          >
            {working === 'suggest'
              ? 'Suggesting…'
              : options.length > 0
                ? 'Suggest other themes'
                : 'Suggest themes'}
          </Button>
          <p className="text-muted-foreground text-xs" role="status">
            {!aiReady
              ? 'Add an AI provider key for this client on the AI assistant page first.'
              : working === 'suggest'
                ? 'This can take a minute.'
                : ''}
          </p>
        </div>
      </section>

      {options.length > 0 && theme && (
        <section className="border-border space-y-4 border-t pt-5">
          <h3 className="text-sm font-semibold">Choose a theme</h3>
          <div role="radiogroup" aria-label="Themes" className="grid gap-3 md:grid-cols-3">
            {options.map((option, index) => (
              <button
                key={option.title}
                type="button"
                role="radio"
                aria-checked={picked === index}
                disabled={busy}
                onClick={() => {
                  setPicked(index);
                  setDraft(option);
                }}
                className={cn(
                  'flex flex-col gap-2 rounded-xl border p-3 text-left text-sm transition disabled:opacity-50',
                  picked === index
                    ? 'border-primary bg-primary/5 ring-primary ring-1'
                    : 'border-border hover:border-primary/40'
                )}
              >
                <span className="font-semibold">{option.title}</span>
                <span>{option.message}</span>
                {option.hook && (
                  <span className="text-muted-foreground text-xs">Opens with: {option.hook}</span>
                )}
                {option.cta && (
                  <span className="text-muted-foreground text-xs">
                    Call to action: {option.cta}
                  </span>
                )}
              </button>
            ))}
          </div>
          {draft && (
            <>
              <CampaignThemeFields
                value={draft}
                weeks={month.weeks}
                disabled={busy}
                onChange={setDraft}
              />
              <Button
                disabled={busy || isOutdated || !draft.title.trim() || !draft.message.trim()}
                onClick={() => onChange('save', theme.id, { action: 'save', ...draft })}
              >
                {working === 'save' ? 'Saving…' : 'Use this theme'}
              </Button>
              {isOutdated ? (
                <p className="text-warning text-xs">
                  You changed the goal or what to promote. Suggest themes again first.
                </p>
              ) : (
                <p className="text-muted-foreground text-xs">
                  Saving makes no posts yet. The Friday weekly plan follows the theme from then on.
                </p>
              )}
            </>
          )}
        </section>
      )}
    </>
  );
}

function ThemeInUse({
  month,
  theme,
  chosen,
  aiImages,
  busy,
  working,
  onChange,
}: StepProps & { theme: CampaignThemeItem; chosen: CampaignThemeOption; aiImages: boolean }) {
  const [draft, setDraft] = useState(chosen);
  const isChanged = JSON.stringify(draft) !== JSON.stringify(chosen);
  const { drafting } = theme;
  const isRunning = drafting.status === 'RUNNING';
  const outlook = campaignOutlook(month.weeks);
  const goal = CAMPAIGN_GOALS.find((item) => item.value === theme.goal);

  function end() {
    if (
      window.confirm(
        `End "${chosen.title}"? The AI stops using it. Its drafts stay in the calendar.${isRunning ? ' The drafting stops too.' : ''}`
      )
    ) {
      onChange('end', theme.id, { action: 'end' });
    }
  }

  return (
    <>
      <section className="border-border bg-surface-muted/40 space-y-3 rounded-xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold" role="status">
            {campaignProgress(theme)}
          </h3>
          {!isRunning && outlook && (
            <Button
              disabled={busy || isChanged}
              onClick={() => onChange('draft', theme.id, { action: 'draft' })}
            >
              {working === 'draft'
                ? 'Starting…'
                : drafting.status === 'NONE'
                  ? 'Draft the month'
                  : 'Draft the rest of the month'}
            </Button>
          )}
        </div>
        {isRunning && (
          <progress
            value={drafting.weeksDone}
            max={drafting.weeks}
            aria-label={campaignProgress(theme)}
            className="accent-primary h-2 w-full"
          />
        )}
        {drafting.note && <p className="text-muted-foreground text-sm">{drafting.note}</p>}
        <p className="text-sm">
          {isRunning
            ? 'You can close this window. The drafts appear in the calendar week by week.'
            : outlook
              ? `${outlook}. Days that already have a post on a channel are skipped.`
              : `Nothing left to fill: the weeks that are left in ${campaignMonthLabel(month.month)} already have posts.`}
        </p>
        <p className="text-muted-foreground text-xs">
          Nothing goes out: every post is a draft that waits for your team. It is not scheduled,
          posted or sent to the client, also when “Send the plan straight to the client” is on.{' '}
          {aiImages
            ? 'AI images are on for this client, and your AI provider charges for each one.'
            : 'Posts that need a picture wait for you to add one.'}
        </p>
        {isChanged && !isRunning && outlook && (
          <p className="text-warning text-xs">Save your changes before you draft the month.</p>
        )}
      </section>

      <section className="space-y-4">
        <p className="text-muted-foreground text-sm">
          Goal: {goal?.label}. Promotes: {theme.focus}
        </p>
        <CampaignThemeFields
          value={draft}
          weeks={month.weeks}
          titleLocked={theme.tagId !== null || isRunning}
          disabled={busy}
          onChange={setDraft}
        />
        <div className="flex flex-wrap justify-between gap-2">
          <Button
            variant="secondary"
            disabled={busy || !isChanged || !draft.title.trim() || !draft.message.trim()}
            onClick={() => onChange('save', theme.id, { action: 'save', ...draft })}
          >
            {working === 'save' ? 'Saving…' : 'Save changes'}
          </Button>
          <Button variant="danger-ghost" disabled={busy} onClick={end}>
            {working === 'end' ? 'Ending…' : 'End theme'}
          </Button>
        </div>
      </section>
    </>
  );
}
