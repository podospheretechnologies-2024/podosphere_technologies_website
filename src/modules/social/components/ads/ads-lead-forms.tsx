'use client';

import { useAdsLeadForms } from '../../hooks/use-ads';
import { savedNoteProps } from '../../hooks/use-saved';
import type { AdsLeadFormPage } from '../../types/ads';
import { Pill } from '../growth/growth-ui';
import { SavedNote } from './saved-note';

const count = new Intl.NumberFormat('en-IN');

const STATUS: Record<string, string> = {
  ACTIVE: 'Active',
  ARCHIVED: 'Archived',
  DELETED: 'Deleted',
  DRAFT: 'Draft',
};

/** The lead forms on the connected Facebook Pages of this client. Read only. */
export function AdsLeadForms({ accountId, onBack }: { accountId: string; onBack: () => void }) {
  const saved = useAdsLeadForms(accountId);
  const { data, error } = saved;
  return (
    <div className="flex-1 overflow-auto bg-[#F0F2F5] p-4">
      <button type="button" onClick={onBack} className="text-[13px] font-semibold text-[#1877F2]">
        ← Campaigns
      </button>
      <h2 className="text-[17px] font-bold text-[#050505]">Lead forms</h2>
      <p className="mb-4 text-[13px] text-[#65676B]">
        Forms on the connected Facebook Pages of this client. Make or change a form in Meta.
      </p>
      {data && <SavedNote {...savedNoteProps(saved)} className="mb-3" />}
      {error && !data && (
        <p className="mb-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-sm text-[#DC2626]">
          {error.message}
        </p>
      )}
      {!data && !error && <p className="text-sm text-[#65676B]">Loading lead forms…</p>}
      {data && <AdsLeadFormPages pages={data.pages} />}
    </div>
  );
}

export function AdsLeadFormPages({ pages }: { pages: AdsLeadFormPage[] }) {
  if (pages.length === 0) {
    return (
      <p className="rounded-lg border border-[#DADDE1] bg-white p-6 text-sm text-[#65676B]">
        No Facebook Page is connected for this client. Connect it on the Channels page.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      {pages.map((page) => (
        <section key={page.pageId} className="rounded-lg border border-[#DADDE1] bg-white p-4">
          <h3 className="mb-2 text-[13px] font-semibold text-[#050505]">{page.pageName}</h3>
          {page.error ? (
            <p className="text-[13px] text-[#DC2626]">{page.error}</p>
          ) : page.forms.length === 0 ? (
            <p className="text-[13px] text-[#65676B]">This Page has no lead forms yet.</p>
          ) : (
            <ul className="text-[13px]">
              {page.forms.map((form) => (
                <li
                  key={form.id}
                  className="flex flex-wrap items-center gap-3 border-t border-[#DADDE1] py-2 first:border-t-0"
                >
                  <span className="min-w-0 flex-1 font-medium break-words">{form.name}</span>
                  <Pill tone={form.status === 'ACTIVE' ? 'good' : 'muted'}>
                    {STATUS[form.status] ?? form.status}
                  </Pill>
                  <span className="w-24 text-right text-[#65676B] tabular-nums">
                    {form.leadsCount === null
                      ? '—'
                      : `${count.format(form.leadsCount)} lead${form.leadsCount === 1 ? '' : 's'}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
