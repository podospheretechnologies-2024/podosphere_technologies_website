'use client';

import { useState, type ReactNode } from 'react';
import useSWR from 'swr';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { fetcher } from '@/shared/lib/fetcher';
import {
  BIO_BUTTON_STYLE_LABELS,
  BIO_BUTTON_STYLES,
  BIO_FONT_LABELS,
  BIO_FONTS,
  BIO_LIMITS,
  BIO_NETWORK_LABELS,
  BIO_NETWORKS,
  type BioNetwork,
} from '../../../config/bio';
import type { BrandKit } from '../../../config/brand-kit';
import { BIO_PAGE_THEMES } from '../../../config/settings';
import { useClientScopeKey } from '../../../hooks/use-client-scope';
import { toBioImage } from '../../../lib/bio-image';
import { parseHexColour } from '../../../lib/colour';
import type { BioLook } from '../../../types/bio';
import { selectClass } from '../../growth/growth-ui';
import { MediaPicker } from '../../posts/composer/media-picker';
import { START_LOOK } from './bio-draft';
import { ItemThumb } from './item-row';
import type { PickSectionProps } from './section';

type Kit = Pick<BrandKit, 'primary_colour' | 'logo_url'>;

/** The look with the client's own colour and logo; what the brand kit leaves out stays. */
export function lookFromKit(look: BioLook, kit: Kit, origin: string): BioLook {
  return {
    ...look,
    button: parseHexColour(kit.primary_colour, look.button),
    logoUrl: toBioImage(kit.logo_url, origin) ?? look.logoUrl,
  };
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <h3 className="text-sm font-medium">{title}</h3>
      {children}
    </div>
  );
}

function ColourField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <input
        type="color"
        aria-label={`Choose the ${label.toLowerCase()} colour`}
        value={parseHexColour(value, '#000000').toLowerCase()}
        onChange={(event) => onChange(event.target.value.toUpperCase())}
        className="border-border h-10 w-12 shrink-0 cursor-pointer rounded-lg border bg-transparent p-1"
      />
      <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
        <span className="w-24 shrink-0">{label}</span>
        <Input value={value} onChange={(event) => onChange(event.target.value)} maxLength={7} />
      </label>
    </div>
  );
}

function PictureField({
  label,
  hint,
  value,
  on,
  onChange,
}: {
  label: string;
  hint: string;
  value: string | null;
  /** Background of the small picture, for a logo. */
  on?: string;
  onChange: (url: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const name = label.toLowerCase();
  return (
    <div className="border-border flex items-center gap-3 rounded-lg border p-2">
      <ItemThumb url={value} on={on} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{label}</p>
        <p className="text-muted-foreground text-xs">{hint}</p>
      </div>
      <div className="flex shrink-0 gap-1">
        {value && (
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Remove the ${name}`}
            onClick={() => onChange(null)}
          >
            Remove
          </Button>
        )}
        <Button
          size="sm"
          variant="secondary"
          aria-label={`Choose the ${name}`}
          onClick={() => setOpen(true)}
        >
          Choose
        </Button>
      </div>
      <MediaPicker
        open={open}
        alreadySelected={[]}
        onePictureFor={`the ${name}`}
        onClose={() => setOpen(false)}
        onInsert={([media]) => media && onChange(media.url)}
      />
    </div>
  );
}

function SocialsField({
  socials,
  onChange,
}: {
  socials: BioLook['socials'];
  onChange: (socials: BioLook['socials']) => void;
}) {
  const change = (at: number, patch: Partial<BioLook['socials'][number]>) =>
    onChange(socials.map((entry, index) => (index === at ? { ...entry, ...patch } : entry)));
  const free = BIO_NETWORKS.find((network) => !socials.some((entry) => entry.network === network));
  return (
    <div className="space-y-2">
      {socials.map((entry, index) => (
        <div key={index} className="flex gap-2">
          <select
            aria-label="Network"
            value={entry.network}
            onChange={(event) => change(index, { network: event.target.value as BioNetwork })}
            className={`${selectClass} w-32 shrink-0`}
          >
            {BIO_NETWORKS.map((network) => (
              <option key={network} value={network}>
                {BIO_NETWORK_LABELS[network]}
              </option>
            ))}
          </select>
          <Input
            aria-label={`Address on ${BIO_NETWORK_LABELS[entry.network]}`}
            type="url"
            value={entry.url}
            onChange={(event) => change(index, { url: event.target.value })}
            placeholder="https://…"
          />
          <Button
            variant="danger-ghost"
            aria-label={`Remove ${BIO_NETWORK_LABELS[entry.network]}`}
            onClick={() => onChange(socials.filter((_, at) => at !== index))}
          >
            Remove
          </Button>
        </div>
      ))}
      {free && socials.length < BIO_LIMITS.socials && (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => onChange([...socials, { network: free, url: '' }])}
        >
          Add social link
        </Button>
      )}
    </div>
  );
}

const OWN = 'own';
const LOOK_OPTIONS = [
  { value: OWN, label: 'Client’s brand' },
  ...BIO_PAGE_THEMES.map((theme) => ({
    value: theme,
    label: { light: 'Light', dark: 'Dark', brand: 'Violet' }[theme],
  })),
] as const;

export function LookSection({ draft, set, oneClient }: PickSectionProps) {
  const { look, ownLook } = draft;
  const scopeKey = useClientScopeKey();
  // Under "All clients" the kit is the agency's own, which has no place on a client's page.
  const { data: kit } = useSWR<BrandKit>(
    oneClient ? ['/api/social/ai/brand-kit', scopeKey] : null,
    ([url]: [string]) => fetcher<BrandKit>(url),
    { revalidateOnFocus: false }
  );
  const fromKit = kit && lookFromKit(look, kit, globalThis.location?.origin ?? '');
  const kitHasMore = fromKit && JSON.stringify(fromKit) !== JSON.stringify(look);
  const setLook = (patch: Partial<BioLook>) => set({ look: { ...look, ...patch } });

  function choose(value: string) {
    if (value !== OWN) return set({ ownLook: false, theme: value });
    // The first time, the page starts in the client's own colours.
    const isUntouched = JSON.stringify(look) === JSON.stringify(START_LOOK);
    set({ ownLook: true, ...(isUntouched && fromKit ? { look: fromKit } : {}) });
  }

  return (
    <div className="space-y-5">
      <SegmentedControl
        label="Look"
        options={LOOK_OPTIONS}
        value={ownLook ? OWN : (draft.theme as (typeof BIO_PAGE_THEMES)[number])}
        onChange={choose}
      />
      {ownLook ? (
        <>
          <Group title="Colours">
            <ColourField
              label="Background"
              value={look.background}
              onChange={(background) => setLook({ background })}
            />
            <ColourField
              label="Buttons"
              value={look.button}
              onChange={(button) => setLook({ button })}
            />
            <p className="text-muted-foreground text-xs">
              Text is black or white by itself, whichever is easier to read.
            </p>
            {kitHasMore && (
              <Button size="sm" variant="secondary" onClick={() => set({ look: fromKit })}>
                Use colour and logo of the brand kit
              </Button>
            )}
          </Group>
          <Group title="Buttons and corners">
            <SegmentedControl
              label="Buttons and corners"
              options={BIO_BUTTON_STYLES.map((value) => ({
                value,
                label: BIO_BUTTON_STYLE_LABELS[value],
              }))}
              value={look.buttonStyle}
              onChange={(buttonStyle) => setLook({ buttonStyle })}
            />
          </Group>
          <Group title="Letters">
            <SegmentedControl
              label="Letters"
              options={BIO_FONTS.map((value) => ({ value, label: BIO_FONT_LABELS[value] }))}
              value={look.font}
              onChange={(font) => setLook({ font })}
            />
          </Group>
          <Group title="Pictures">
            <PictureField
              label="Cover"
              hint="Across the top of the page, about 16:9"
              value={look.coverUrl}
              onChange={(coverUrl) => setLook({ coverUrl })}
            />
            <PictureField
              label="Logo"
              hint="Best with a see-through background. Shown in place of the round picture."
              value={look.logoUrl}
              on={parseHexColour(look.background, '#FFFFFF')}
              onChange={(logoUrl) => setLook({ logoUrl })}
            />
          </Group>
        </>
      ) : null}
      {!(ownLook && look.logoUrl) && (
        <PictureField
          label="Round picture"
          hint="Without one, the first letter of the title is shown."
          value={draft.avatarUrl || null}
          onChange={(url) => set({ avatarUrl: url ?? '' })}
        />
      )}
      {ownLook && (
        <Group title="Social links">
          <SocialsField socials={look.socials} onChange={(socials) => setLook({ socials })} />
        </Group>
      )}
    </div>
  );
}
