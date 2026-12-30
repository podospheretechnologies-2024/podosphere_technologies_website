'use client';

import Image from 'next/image';
import { useState, type ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input, inputClass } from '@/shared/components/ui/input';
import { Modal } from '@/shared/components/ui/modal';
import { typedNumber } from '@/shared/components/ui/number-field';
import { cn } from '@/shared/lib/cn';
import {
  ADS_LEAD_BUTTONS,
  budgetAmountHint,
  toMetaMinorUnits,
  type AdsLeadButton,
} from '../../config/ads';
import { createAdsLeadCampaign, useAdsLeadForms } from '../../hooks/use-ads';
import { savedNoteProps } from '../../hooks/use-saved';
import { useMediaLibrary } from '../../hooks/use-media-library';
import type { MediaItem } from '../../types/media';
import type { AdsChangeRunner } from './ads-change-dialog';
import { shortMoney } from './ads-extra-columns';
import { SavedNote } from './saved-note';

// Countries of the EU are left out: Meta asks there who pays for the ad, and this form does not.
const COUNTRY_CODES = [
  'IN',
  'AE',
  'SA',
  'QA',
  'KW',
  'OM',
  'BH',
  'US',
  'GB',
  'CA',
  'AU',
  'NZ',
  'SG',
  'MY',
  'NP',
  'BD',
  'LK',
  'ZA',
];
const countryNames = new Intl.DisplayNames(['en'], { type: 'region' });
const countryName = (code: string) => countryNames.of(code) ?? code;

const AGES = Array.from({ length: 65 - 18 + 1 }, (_, index) => 18 + index);
const ageLabel = (age: number) => (age === 65 ? '65 and older' : String(age));

export interface LeadCampaignDraft {
  pageId: string;
  formId: string;
  name: string;
  budget: string;
  countries: string[];
  ageMin: number;
  ageMax: number;
  message: string;
  headline: string;
  button: AdsLeadButton;
  picture: Pick<MediaItem, 'id' | 'name' | 'url'> | null;
  notSpecialCategory: boolean;
}

export const EMPTY_LEAD_CAMPAIGN: LeadCampaignDraft = {
  pageId: '',
  formId: '',
  name: '',
  budget: '',
  countries: ['IN'],
  ageMin: 18,
  ageMax: 65,
  message: '',
  headline: '',
  button: 'LEARN_MORE',
  picture: null,
  notSpecialCategory: false,
};

/** The first thing that is still missing, in the order of the form. Null when all is there. */
export function leadCampaignProblem(draft: LeadCampaignDraft, currency: string): string | null {
  if (!draft.pageId) return 'Choose a Facebook Page.';
  if (!draft.formId) return 'Choose a lead form.';
  if (!draft.name.trim()) return 'Enter a name.';
  const budget = typedNumber(draft.budget);
  if (budget === null) return 'Enter a daily budget.';
  if (toMetaMinorUnits(budget, currency) === null) return budgetAmountHint(currency);
  if (!draft.countries.length) return 'Choose a country.';
  if (draft.ageMin > draft.ageMax) return 'The youngest age is above the oldest age.';
  if (!draft.message.trim()) return 'Enter the text of the ad.';
  if (!draft.headline.trim()) return 'Enter a headline.';
  if (!draft.picture) return 'Choose a picture.';
  if (!draft.notSpecialCategory) return 'Confirm what the ad is not about.';
  return null;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      {label}
      {children}
    </label>
  );
}

/** What will be made, in the words of the form, right before it is made. */
export function LeadCampaignSummary({
  draft,
  pageName,
  formName,
  currency,
}: {
  draft: LeadCampaignDraft;
  pageName: string;
  formName: string;
  currency: string;
}) {
  const budget = typedNumber(draft.budget) ?? 0;
  const rows: [string, string][] = [
    ['Name', draft.name.trim()],
    ['Facebook Page', pageName],
    ['Lead form', formName],
    [
      'Daily budget',
      `${shortMoney(budget, currency)}, up to ${shortMoney(budget * 30, currency)} over 30 days once it is on`,
    ],
    ['Countries', draft.countries.map(countryName).join(', ')],
    ['Age', `${draft.ageMin} to ${ageLabel(draft.ageMax)}`],
    ['Text', draft.message.trim()],
    ['Headline', draft.headline.trim()],
    ['Button', ADS_LEAD_BUTTONS.find((item) => item.value === draft.button)?.label ?? draft.button],
    ['Picture', draft.picture?.name ?? ''],
  ];
  return (
    <>
      <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="break-words whitespace-pre-wrap">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm font-medium">
        Everything is created paused. Nothing is spent until the campaign, the ad set and the ad are
        all turned on.
      </p>
    </>
  );
}

function PictureChoice({
  chosen,
  onChoose,
}: {
  chosen: string | null;
  onChoose: (media: MediaItem) => void;
}) {
  const [page, setPage] = useState(1);
  const { data, error } = useMediaLibrary(page, '');
  const pictures = data?.results.filter((media) => media.type === 'image') ?? [];
  return (
    <div className="flex flex-col gap-2 text-sm">
      Picture
      {error && !data && <p className="text-danger">Could not load the media library.</p>}
      {!data && !error && <p className="text-muted-foreground">Loading pictures…</p>}
      {data && pictures.length === 0 && (
        <p className="text-muted-foreground">
          No pictures here. Upload one on the Media page first.
        </p>
      )}
      <div className="grid max-h-56 grid-cols-4 gap-2 overflow-y-auto sm:grid-cols-6">
        {pictures.map((media) => (
          <button
            key={media.id}
            type="button"
            aria-pressed={chosen === media.id}
            aria-label={media.name}
            onClick={() => onChoose(media)}
            className={cn(
              'bg-surface-muted relative aspect-square overflow-hidden rounded-lg border-2',
              chosen === media.id ? 'border-primary' : 'hover:border-border border-transparent'
            )}
          >
            <Image src={media.url} alt="" fill unoptimized sizes="120px" className="object-cover" />
          </button>
        ))}
      </div>
      {(data?.pages ?? 0) > 1 && (
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
            className="disabled:opacity-40"
          >
            Previous
          </button>
          Page {page} of {data!.pages}
          <button
            type="button"
            disabled={page >= data!.pages}
            onClick={() => setPage(page + 1)}
            className="disabled:opacity-40"
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Makes one paused lead campaign: a form, then a summary with the button. Mount it when it opens;
 * it keeps one request id, so a second click or a retry never makes a second campaign.
 */
export function AdsCreateLeadCampaign({
  accountId,
  currency,
  onRun,
  onClose,
}: {
  accountId: string;
  currency: string;
  onRun: AdsChangeRunner;
  onClose: () => void;
}) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [draft, setDraft] = useState(EMPTY_LEAD_CAMPAIGN);
  const [summary, setSummary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saved = useAdsLeadForms(accountId);
  const { data, error: loadError } = saved;

  const set = (patch: Partial<LeadCampaignDraft>) => setDraft((now) => ({ ...now, ...patch }));
  const page = data?.pages.find((item) => item.pageId === draft.pageId);
  const forms = page?.forms.filter((form) => form.status === 'ACTIVE') ?? [];
  const problem = leadCampaignProblem(draft, currency);

  async function create() {
    const budget = typedNumber(draft.budget);
    const { picture, notSpecialCategory } = draft;
    if (busy || problem || budget === null || !picture || !notSpecialCategory) return;
    setBusy(true);
    setError(null);
    try {
      await onRun(async () => {
        await createAdsLeadCampaign(accountId, {
          requestId,
          pageId: draft.pageId,
          formId: draft.formId,
          name: draft.name.trim(),
          dailyBudget: budget,
          countries: draft.countries,
          ageMin: draft.ageMin,
          ageMax: draft.ageMax,
          message: draft.message.trim(),
          headline: draft.headline.trim(),
          mediaId: picture.id,
          button: draft.button,
          notSpecialCategory,
          confirm: true,
        });
        return `Created ${draft.name.trim()}, paused. You find it under Paused; nothing is spent until the campaign, the ad set and the ad are all turned on.`;
      });
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not create this in Meta');
      setBusy(false);
    }
  }

  const selectAge = (key: 'ageMin' | 'ageMax', label: string) => (
    <Field label={label}>
      <select
        className={inputClass}
        value={draft[key]}
        onChange={(event) => set({ [key]: Number(event.target.value) })}
      >
        {AGES.map((age) => (
          <option key={age} value={age}>
            {ageLabel(age)}
          </option>
        ))}
      </select>
    </Field>
  );

  return (
    <Modal
      open
      size="lg"
      title={summary ? 'Check the new lead campaign' : 'New lead campaign'}
      description={
        summary
          ? undefined
          : 'One campaign with one ad set and one ad. For housing, jobs, finance or politics, create it in Meta Ads Manager.'
      }
      onClose={onClose}
    >
      <div className="flex flex-col gap-4">
        {summary ? (
          <LeadCampaignSummary
            draft={draft}
            pageName={page?.pageName ?? ''}
            formName={forms.find((form) => form.id === draft.formId)?.name ?? ''}
            currency={currency}
          />
        ) : (
          <>
            {loadError && !data && <p className="text-danger text-sm">{loadError.message}</p>}
            {data?.pages.length === 0 && (
              <p className="text-danger text-sm">
                No Facebook Page is connected for this client. Connect it on the Channels page
                first.
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Facebook Page">
                <select
                  className={inputClass}
                  value={draft.pageId}
                  disabled={!data}
                  onChange={(event) => set({ pageId: event.target.value, formId: '' })}
                >
                  <option value="">{data || loadError ? 'Choose a Page' : 'Loading…'}</option>
                  {data?.pages.map((item) => (
                    <option key={item.pageId} value={item.pageId}>
                      {item.pageName}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Lead form">
                <select
                  className={inputClass}
                  value={draft.formId}
                  disabled={!forms.length}
                  onChange={(event) => set({ formId: event.target.value })}
                >
                  <option value="">Choose a form</option>
                  {forms.map((form) => (
                    <option key={form.id} value={form.id}>
                      {form.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Campaign name">
                <Input
                  value={draft.name}
                  maxLength={200}
                  onChange={(event) => set({ name: event.target.value })}
                />
              </Field>
              <Field label={`Daily budget (${currency})`}>
                <Input
                  type="number"
                  min={0}
                  step="any"
                  value={draft.budget}
                  onChange={(event) => set({ budget: event.target.value })}
                />
              </Field>
              {selectAge('ageMin', 'Youngest age')}
              {selectAge('ageMax', 'Oldest age')}
            </div>
            {page?.error && <p className="text-danger text-sm">{page.error}</p>}
            {page && !page.error && forms.length === 0 && (
              <p className="text-danger text-sm">This Page has no active lead form.</p>
            )}
            {data && (
              <div className="flex flex-col gap-1">
                <p className="text-muted-foreground text-xs">
                  A form you just made in Meta is missing here? Press Refresh.
                </p>
                <SavedNote {...savedNoteProps(saved)} />
              </div>
            )}
            <fieldset className="text-sm">
              <legend className="mb-1">Countries (up to 10)</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {COUNTRY_CODES.map((code) => {
                  const checked = draft.countries.includes(code);
                  return (
                    <label key={code} className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!checked && draft.countries.length >= 10}
                        onChange={() =>
                          set({
                            countries: checked
                              ? draft.countries.filter((item) => item !== code)
                              : [...draft.countries, code],
                          })
                        }
                      />
                      {countryName(code)}
                    </label>
                  );
                })}
              </div>
            </fieldset>
            <Field label="Text of the ad">
              <textarea
                className={cn(inputClass, 'h-28 py-2')}
                value={draft.message}
                maxLength={2000}
                onChange={(event) => set({ message: event.target.value })}
              />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Headline">
                <Input
                  value={draft.headline}
                  maxLength={255}
                  onChange={(event) => set({ headline: event.target.value })}
                />
              </Field>
              <Field label="Button">
                <select
                  className={inputClass}
                  value={draft.button}
                  onChange={(event) => set({ button: event.target.value as AdsLeadButton })}
                >
                  {ADS_LEAD_BUTTONS.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <PictureChoice
              chosen={draft.picture?.id ?? null}
              onChoose={(media) => set({ picture: media })}
            />
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={draft.notSpecialCategory}
                onChange={(event) => set({ notSpecialCategory: event.target.checked })}
              />
              This ad is not about housing, jobs, finance or politics
            </label>
          </>
        )}
        {error && (
          <p role="alert" className="text-danger text-sm">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {!summary && problem && (
            <p className="text-muted-foreground mr-auto text-sm">{problem}</p>
          )}
          {summary ? (
            <>
              <Button variant="secondary" onClick={() => setSummary(false)} disabled={busy}>
                Back
              </Button>
              <Button onClick={() => void create()} disabled={busy}>
                {busy ? 'Creating…' : 'Create paused campaign'}
              </Button>
            </>
          ) : (
            <>
              <Button variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button onClick={() => setSummary(true)} disabled={Boolean(problem)}>
                Check and create
              </Button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
