'use client';

import type { ReactNode } from 'react';
import { Input } from '@/shared/components/ui/input';
import {
  CAMPAIGN_ANGLE_MAX_LENGTH,
  CAMPAIGN_CTA_MAX_LENGTH,
  CAMPAIGN_HOOK_MAX_LENGTH,
  CAMPAIGN_MESSAGE_MAX_LENGTH,
  CAMPAIGN_TITLE_MAX_LENGTH,
} from '../../config/campaign-themes';
import { campaignWeekLabel } from '../../lib/campaign-themes.client';
import type { CampaignThemeOption, CampaignWeekOutlook } from '../../types/campaign-theme';

interface CampaignThemeFieldsProps {
  value: CampaignThemeOption;
  weeks: readonly CampaignWeekOutlook[];
  /** There are drafts with the title as their tag. */
  titleLocked?: boolean;
  disabled: boolean;
  onChange: (value: CampaignThemeOption) => void;
}

/** The text of a theme, as the AI gets it for every week. */
export function CampaignThemeFields({
  value,
  weeks,
  titleLocked = false,
  disabled,
  onChange,
}: CampaignThemeFieldsProps) {
  const text = (key: 'title' | 'message' | 'hook' | 'cta', maxLength: number) => ({
    value: value[key],
    maxLength,
    disabled,
    onChange: (event: { target: { value: string } }) =>
      onChange({ ...value, [key]: event.target.value }),
  });
  const setAngle = (monday: string, angle: string) =>
    onChange({
      ...value,
      angles: value.angles.some((item) => item.monday === monday)
        ? value.angles.map((item) => (item.monday === monday ? { monday, angle } : item))
        : [...value.angles, { monday, angle }],
    });

  return (
    <div className="space-y-4">
      <Field
        label="Title"
        hint={
          titleLocked
            ? 'Its drafts carry this title as their tag, so it stays as it is.'
            : 'Also the tag on the drafts.'
        }
      >
        <Input {...text('title', CAMPAIGN_TITLE_MAX_LENGTH)} disabled={disabled || titleLocked} />
      </Field>
      <Field label="Message">
        <Input {...text('message', CAMPAIGN_MESSAGE_MAX_LENGTH)} />
      </Field>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="How posts open">
          <Input {...text('hook', CAMPAIGN_HOOK_MAX_LENGTH)} />
        </Field>
        <Field label="Call to action">
          <Input {...text('cta', CAMPAIGN_CTA_MAX_LENGTH)} />
        </Field>
      </div>
      {weeks.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-medium">What each week is about</legend>
          {weeks.map((week) => (
            <label key={week.monday} className="flex flex-col gap-1 sm:flex-row sm:items-center">
              <span className="text-muted-foreground w-28 shrink-0 text-xs">
                {campaignWeekLabel(week)}
              </span>
              <Input
                value={value.angles.find((item) => item.monday === week.monday)?.angle ?? ''}
                maxLength={CAMPAIGN_ANGLE_MAX_LENGTH}
                disabled={disabled}
                onChange={(event) => setAngle(week.monday, event.target.value)}
              />
            </label>
          ))}
        </fieldset>
      )}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="text-muted-foreground block text-xs">{hint}</span>}
    </label>
  );
}
