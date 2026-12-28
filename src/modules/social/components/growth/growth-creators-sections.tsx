'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import {
  ADD_UP_NOTE,
  CREATOR_DEALS,
  DISCLOSURE_NOTE,
  ESTIMATE_NOTE,
  RATIO_NOTE,
} from '../../config/creators';
import { formatMoneyParts } from '../../lib/money-parts';
import type { SalesSum } from '../../types/post-sales';
import {
  dayText,
  Notice,
  numberOrNull,
  plural,
  salesText,
  textOf,
  useAction,
  useEdits,
} from './creators-shared';
import { count, GROWTH_API, growthCall, money } from './growth-api';
import type { SectionProps } from './growth-creators-drawer';
import {
  CopyButton,
  Empty,
  ErrorLine,
  Field,
  KeyValues,
  selectClass,
  textareaClass,
} from './growth-ui';

export function SaveRow({
  isBusy,
  isChanged,
  error,
}: {
  isBusy: boolean;
  isChanged: boolean;
  error: string | null;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="submit" size="sm" disabled={isBusy || !isChanged}>
        {isBusy ? 'Saving…' : 'Save'}
      </Button>
      {isChanged && !isBusy && <span className="text-warning text-xs">Not saved yet</span>}
      <ErrorLine error={error} />
    </div>
  );
}

export function DetailsSection({
  collab,
  panel,
  onChanged,
  onUnsaved,
  onRemoved,
}: SectionProps & { onRemoved: () => void }) {
  const { creator } = collab;
  const { contact } = creator;
  const { form, set, isChanged, clear } = useEdits(
    {
      name: creator.name,
      instagram: creator.instagram ?? '',
      youtube: creator.youtube ?? '',
      otherHandle: creator.otherHandle ?? '',
      city: creator.city ?? '',
      phone: contact?.phone ?? '',
      email: contact?.email ?? '',
      notes: contact?.notes ?? '',
    },
    (isUnsaved) => onUnsaved('details', isUnsaved)
  );
  const { isBusy, error, run } = useAction(onChanged);
  const save = async () => {
    if (await run(() => growthCall(`/creators/${creator.id}`, 'PATCH', form))) clear();
  };
  const field = (key: keyof typeof form, label: string, max: number, extra = {}) => (
    <Field label={label}>
      <Input
        value={form[key]}
        maxLength={max}
        onChange={(e) => set(key, e.target.value)}
        {...extra}
      />
    </Field>
  );

  return (
    <div className="flex flex-col gap-6">
      {panel.canEdit ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            {field('name', 'Name', 120, { required: true })}
            {field('city', 'City', 80)}
            {field('instagram', 'Instagram', 65, { placeholder: '@name', autoCapitalize: 'none' })}
            {field('youtube', 'YouTube', 121, { placeholder: '@channel', autoCapitalize: 'none' })}
            {field('phone', 'Phone', 32, { type: 'tel' })}
            {field('email', 'Email', 191, { type: 'email' })}
          </div>
          {field('otherHandle', 'Other profile', 120)}
          <Field label="Notes">
            <textarea
              className={textareaClass}
              value={form.notes}
              maxLength={5000}
              onChange={(e) => set('notes', e.target.value)}
            />
          </Field>
          <p className="text-muted-foreground text-xs">
            These details are the same for every client this creator works with. Put what only
            concerns {panel.clientName} under Agreement.
          </p>
          <SaveRow isBusy={isBusy} isChanged={isChanged} error={error} />
        </form>
      ) : (
        <>
          <KeyValues
            items={[
              ['Instagram', creator.instagram && `@${creator.instagram}`],
              ['YouTube', creator.youtube],
              ['Other profile', creator.otherHandle],
              ['City', creator.city],
            ]}
          />
          <Empty>Phone, email and notes are only shown to people who may draft.</Empty>
        </>
      )}
      {panel.canApprove && (
        <RemoveCreator collab={collab} panel={panel} onChanged={onChanged} onRemoved={onRemoved} />
      )}
    </div>
  );
}

type RemoveWhat = 'collab' | 'creator' | 'everywhere';

/** Hand over or delete what is kept about the person. */
function RemoveCreator({
  collab,
  panel,
  onChanged,
  onRemoved,
}: Pick<SectionProps, 'collab' | 'panel' | 'onChanged'> & { onRemoved: () => void }) {
  const { creator } = collab;
  const [isAsking, setIsAsking] = useState(false);
  const [what, setWhat] = useState<RemoveWhat>('collab');
  const [files, setFiles] = useState(false);
  const { isBusy, error, run } = useAction(onChanged);
  const others = creator.otherClients ?? 0;
  const options: { id: RemoveWhat; label: string }[] = [
    { id: 'collab', label: `Only “${collab.title}”` },
    { id: 'creator', label: `${creator.name} with everything kept for ${panel.clientName}` },
    ...(others > 0
      ? [
          {
            id: 'everywhere' as const,
            label: `${creator.name} everywhere, also from ${plural(others, 'other client')}`,
          },
        ]
      : []),
  ];

  const remove = async () => {
    const query = new URLSearchParams({
      ...(what === 'everywhere' ? { everywhere: '1' } : {}),
      ...(files ? { files: '1' } : {}),
    });
    const path = what === 'collab' ? `collabs/${collab.id}` : creator.id;
    if (await run(() => growthCall(`/creators/${path}?${query}`, 'DELETE'))) onRemoved();
  };

  return (
    <section className="border-border flex flex-col gap-3 border-t pt-4">
      <h3 className="text-sm font-semibold">Data of this creator</h3>
      <div className="flex flex-wrap gap-2">
        {panel.canEdit && (
          <a
            href={`${GROWTH_API}/creators/${creator.id}/export`}
            download
            className="border-border hover:bg-surface-muted inline-flex h-8 items-center rounded-lg border px-3 text-sm font-medium"
          >
            Download everything (JSON)
          </a>
        )}
        {!isAsking && (
          <Button size="sm" variant="danger-ghost" onClick={() => setIsAsking(true)}>
            Delete…
          </Button>
        )}
      </div>
      {isAsking && (
        <div className="border-danger/40 flex flex-col gap-3 rounded-lg border p-3 text-sm">
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 font-semibold">What should be deleted?</legend>
            {options.map(({ id, label }) => (
              <label key={id} className="flex items-start gap-2">
                <input
                  type="radio"
                  name="creator-remove"
                  className="mt-1"
                  checked={what === id}
                  onChange={() => setWhat(id)}
                />
                <span className="min-w-0 break-words">{label}</span>
              </label>
            ))}
          </fieldset>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-1"
              checked={files}
              onChange={(e) => setFiles(e.target.checked)}
            />
            <span>
              Also delete the files they sent
              <span className="text-muted-foreground block text-xs">
                They go out of the media library. Posts that already use them keep them.
              </span>
            </span>
          </label>
          <p className="text-muted-foreground text-xs">
            Deliverables and codes are deleted, and the tracked link stops working: people who open
            it no longer reach the store. The orders stay in the store&apos;s numbers, without the
            creator. This cannot be undone.
            {!panel.isAdmin &&
              ' If the creator wants to be deleted completely, ask an owner or admin.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="danger" disabled={isBusy} onClick={() => void remove()}>
              {isBusy ? 'Deleting…' : 'Delete'}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={isBusy}
              onClick={() => setIsAsking(false)}
            >
              Cancel
            </Button>
          </div>
          <ErrorLine error={error} />
        </div>
      )}
    </section>
  );
}

export function DisclosureNote({ dealType }: { dealType: string }) {
  if (dealType !== 'paid' && dealType !== 'gifted') return null;
  return (
    <p role="note" className="bg-warning/10 rounded-lg px-3 py-2 text-sm">
      {DISCLOSURE_NOTE}
    </p>
  );
}

export function AgreementSection({ collab, panel, onChanged, onUnsaved }: SectionProps) {
  const { currency } = panel.store;
  const { form, set, isChanged, clear } = useEdits(
    {
      title: collab.title,
      dealType: collab.dealType as string,
      feeAmount: textOf(collab.feeAmount),
      commissionPercent: textOf(collab.commissionPercent),
      productValue: textOf(collab.productValue),
      agreedNote: collab.agreedNote ?? '',
    },
    (isUnsaved) => onUnsaved('agreement', isUnsaved)
  );
  const { isBusy, error, run } = useAction(onChanged);
  const save = async () => {
    const body = {
      ...form,
      feeAmount: numberOrNull(form.feeAmount),
      commissionPercent: numberOrNull(form.commissionPercent),
      productValue: numberOrNull(form.productValue),
    };
    if (await run(() => growthCall(`/creators/collabs/${collab.id}`, 'PATCH', body))) clear();
  };
  const number = (key: 'feeAmount' | 'commissionPercent' | 'productValue', label: string) => (
    <Field label={label}>
      <Input
        type="number"
        min={0}
        max={key === 'commissionPercent' ? 100 : undefined}
        step="any"
        inputMode="decimal"
        value={form[key]}
        onChange={(e) => set(key, e.target.value)}
      />
    </Field>
  );

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <fieldset disabled={!panel.canEdit} className="flex flex-col gap-3">
        <DisclosureNote dealType={form.dealType} />
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
          <Field label="What is it for?">
            <Input
              required
              value={form.title}
              maxLength={160}
              onChange={(e) => set('title', e.target.value)}
            />
          </Field>
          <Field label="Deal">
            <select
              className={selectClass}
              value={form.dealType}
              onChange={(e) => set('dealType', e.target.value)}
            >
              {CREATOR_DEALS.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="grid items-end gap-3 sm:grid-cols-3">
          {number('feeAmount', `Fee (${currency})`)}
          {number('commissionPercent', 'Commission (% of sales)')}
          {number('productValue', `Value of the product (${currency})`)}
        </div>
        <Field label="What was agreed">
          <textarea
            className={`${textareaClass} min-h-32`}
            value={form.agreedNote}
            maxLength={5000}
            placeholder="What they make, by when, how often they may be asked for changes, when they are paid"
            onChange={(e) => set('agreedNote', e.target.value)}
          />
        </Field>
        <p className="text-muted-foreground text-xs">
          Only a note for your team and the numbers for the estimate. Nothing is paid from here.
        </p>
        {panel.canEdit && <SaveRow isBusy={isBusy} isChanged={isChanged} error={error} />}
      </fieldset>
    </form>
  );
}

export function CodeSection({ collab, panel, onChanged, onUnsaved }: SectionProps) {
  const { codes, link } = collab;
  const { canEdit, store } = panel;
  const code = useEdits({ code: '', startsOn: '' }, (isUnsaved) =>
    onUnsaved('code:new', isUnsaved)
  );
  const page = useEdits({ url: link?.targetUrl ?? '' }, (isUnsaved) =>
    onUnsaved('code:link', isUnsaved)
  );
  const action = useAction(onChanged);

  const addCode = async () => {
    const { startsOn, ...body } = code.form;
    const isAdded = await action.run(() =>
      growthCall(`/creators/collabs/${collab.id}/codes`, 'POST', {
        ...body,
        startsOn: startsOn || undefined,
      })
    );
    if (isAdded) code.clear();
  };
  const saveLink = async () => {
    const isSaved = await action.run(() =>
      growthCall(`/creators/collabs/${collab.id}/link`, 'PUT', {
        targetUrl: page.form.url.trim() || undefined,
      })
    );
    if (isSaved) page.clear();
  };

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold">Coupon code</h3>
        {codes.length === 0 && <Empty>No code yet.</Empty>}
        <ul className="flex flex-col gap-2">
          {codes.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-2 text-sm">
              <b className="break-all">{row.code}</b>
              <CopyButton label="Copy" text={row.code} />
              <span className="text-muted-foreground text-xs">
                counts from {dayText(row.startsOn)}
              </span>
              {canEdit && (
                <Button
                  size="sm"
                  variant="danger-ghost"
                  className="ml-auto h-7"
                  disabled={action.isBusy}
                  aria-label={`Remove code ${row.code}`}
                  onClick={() => {
                    if (
                      !window.confirm(
                        `Orders with ${row.code} will no longer count here. Remove it?`
                      )
                    )
                      return;
                    void action.run(() => growthCall(`/creators/codes/${row.id}`, 'DELETE'));
                  }}
                >
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
        {canEdit && (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void addCode();
            }}
          >
            <Field label="Code from Shopify">
              <Input
                value={code.form.code}
                maxLength={64}
                autoComplete="off"
                className="uppercase"
                onChange={(e) => code.set('code', e.target.value)}
              />
            </Field>
            <Field label="Counts from (empty = today)">
              <Input
                type="date"
                value={code.form.startsOn}
                onChange={(e) => code.set('startsOn', e.target.value)}
              />
            </Field>
            <Button type="submit" disabled={action.isBusy || !code.form.code.trim()}>
              Add code
            </Button>
            <p className="text-muted-foreground w-full text-xs">
              Make the code in Shopify first and give it to this creator only. Orders of the last 60
              days can still be counted: press Refresh orders afterwards.
            </p>
          </form>
        )}
      </section>

      <section className="border-border flex flex-col gap-3 border-t pt-4">
        <h3 className="text-sm font-semibold">Tracked link to the store</h3>
        {!store.connected && (
          <Empty>Connect this client&apos;s Shopify store in Setup to make a link.</Empty>
        )}
        {link ? (
          <div className="flex flex-col gap-1 text-sm">
            <span className="flex flex-wrap items-center gap-2">
              <b className="break-all select-all">{link.shortUrl}</b>
              <CopyButton label="Copy" text={link.shortUrl} />
            </span>
            <span className="text-muted-foreground text-xs break-all">
              {plural(link.clicks, 'link opening')} · leads to {link.targetUrl}
            </span>
          </div>
        ) : (
          store.connected && <Empty>No link yet.</Empty>
        )}
        {canEdit && store.connected && (
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void saveLink();
            }}
          >
            <Field label="Page of the store (empty = home page)">
              <Input
                type="url"
                value={page.form.url}
                placeholder={store.url ?? undefined}
                onChange={(e) => page.set('url', e.target.value)}
              />
            </Field>
            <p className="text-muted-foreground text-xs">
              {link
                ? 'With another page, the same link leads there. The creator does not have to change anything.'
                : 'For a bio, a story or a description. A link in an Instagram caption cannot be tapped, so use a code there.'}
            </p>
            <Button
              type="submit"
              size="sm"
              className="self-start"
              disabled={action.isBusy || (link !== null && !page.isChanged)}
            >
              {link ? 'Change page' : 'Make link'}
            </Button>
          </form>
        )}
      </section>
      <ErrorLine error={action.error} />
    </div>
  );
}

export function SalesSection({ collab, panel }: SectionProps) {
  const { sales, estimate, codes, link, commissionPercent, feeAmount, productValue } = collab;
  const { store, ordersReadAt } = panel;
  const { currency } = store;
  const hasCost = estimate.cost > 0;
  const perOne = (value: number) =>
    new Intl.NumberFormat('en-IN', {
      ...{ style: 'currency', currency, maximumFractionDigits: 2 },
    } as const).format(value);
  const rows: { label: string; hint: string; sum: SalesSum }[] = [
    { label: 'Sure: coupon', hint: 'Paid with the code of this creator', sum: sales.sure },
    {
      label: 'Likely: last click',
      hint: 'The last visit before the order came from the link',
      sum: sales.likely,
    },
    { label: 'Total', hint: 'Without cancelled orders', sum: sales.total },
    {
      label: 'Earlier click (not in total)',
      hint: 'Came from the link first, but bought on a later visit',
      sum: sales.earlier,
    },
  ];

  if (!store.connected) {
    return <Empty>Connect this client&apos;s Shopify store in Setup to count orders.</Empty>;
  }
  return (
    <div className="flex flex-col gap-5">
      {codes.length === 0 && !link && (
        <Notice>
          Add a coupon code or make a link first. Without one, no order can be matched.
        </Notice>
      )}
      <section className="flex flex-col gap-2">
        <table className="w-full text-sm tabular-nums">
          <caption className="sr-only">Orders of this creator so far</caption>
          <thead className="text-muted-foreground text-xs">
            <tr>
              <th scope="col" className="py-1 text-left font-medium">
                How sure
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                Orders
              </th>
              <th scope="col" className="py-1 pl-3 text-right font-medium">
                Sales
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ label, hint, sum }) => (
              <tr
                key={label}
                className={`border-border border-t align-top ${label === 'Total' ? 'font-semibold' : ''}`}
              >
                <th
                  scope="row"
                  className={`py-2 text-left ${label === 'Total' ? '' : 'font-normal'}`}
                >
                  {label}
                  <span className="text-muted-foreground block text-xs font-normal">{hint}</span>
                </th>
                <td className="py-2 text-right">{count(sum.orders)}</td>
                <td className="py-2 pl-3 text-right whitespace-nowrap">{salesText(sum)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-muted-foreground text-xs">
          {ADD_UP_NOTE} {ordersReadAt && `Orders read until ${dayText(ordersReadAt)}.`}
          {link && ` ${plural(link.clicks, 'link opening')} so far.`}
        </p>
      </section>

      <section className="bg-surface-muted flex flex-col gap-2 rounded-lg p-3 text-sm">
        <h3 className="font-semibold">
          Estimated cost: {hasCost ? money(estimate.cost, currency) : '–'}
        </h3>
        {hasCost ? (
          <p className="text-muted-foreground text-xs">
            {[
              feeAmount && `Fee ${money(feeAmount, currency)}`,
              commissionPercent &&
                `${commissionPercent}% of ${formatMoneyParts(sales.total.sales) || money(0, currency)}`,
              productValue && `product ${money(productValue, currency)}`,
            ]
              .filter(Boolean)
              .join(' + ')}
          </p>
        ) : (
          <p className="text-muted-foreground text-xs">
            Fill in the fee, commission or value of the product under Agreement.
          </p>
        )}
        {estimate.salesPerUnit !== null && (
          <p>
            Tracked sales per {money(1, currency)} of estimated cost:{' '}
            <b className="tabular-nums">{perOne(estimate.salesPerUnit)}</b>
            <span className="text-muted-foreground block text-xs">{RATIO_NOTE}</span>
          </p>
        )}
        <p className="text-muted-foreground text-xs">{ESTIMATE_NOTE}</p>
      </section>
    </div>
  );
}
