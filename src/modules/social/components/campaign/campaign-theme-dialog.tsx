'use client';

import { useState } from 'react';
import { Modal } from '@/shared/components/ui/modal';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { campaignMonthLabel, defaultCampaignMonth } from '../../lib/campaign-themes.client';
import type { CampaignThemesResponse } from '../../types/campaign-theme';
import { CampaignMonthEditor } from './campaign-month-editor';

interface CampaignThemeDialogProps {
  open: boolean;
  clientId: string;
  clientName: string;
  data: CampaignThemesResponse;
  /** Month to start with; the one in use when it is left out. */
  initialMonth?: string;
  onChanged: (data: CampaignThemesResponse) => void;
  onClose: () => void;
}

/** Agency only: choose one theme for a client's month and draft the month around it. */
export function CampaignThemeDialog({
  open,
  clientId,
  clientName,
  data,
  initialMonth,
  onChanged,
  onClose,
}: CampaignThemeDialogProps) {
  const [picked, setPicked] = useState<string | null>(null);
  /** Another month while the AI is working would show its answer in the wrong place. */
  const [busy, setBusy] = useState(false);
  const wanted = picked ?? initialMonth ?? defaultCampaignMonth(data.months);
  const month = data.months.find((item) => item.month === wanted) ?? data.months[0];
  const { theme } = month;

  return (
    <Modal
      open={open}
      size="lg"
      title={`Campaign theme for ${clientName}`}
      description="One goal and one theme for a month of posts. Clients do not see themes."
      onClose={onClose}
    >
      <div className="space-y-6">
        <SegmentedControl
          label="Month"
          options={data.months.map((item) => ({
            value: item.month,
            label: campaignMonthLabel(item.month),
          }))}
          value={month.month}
          onChange={setPicked}
          disabled={busy}
        />
        <CampaignMonthEditor
          // New suggestions, a theme put in use or ended: start again from what is stored.
          key={[
            month.month,
            theme?.id,
            theme?.status,
            theme?.goal,
            theme?.focus,
            ...(theme?.options ?? []).map((option) => option.title),
          ].join('|')}
          clientId={clientId}
          month={month}
          today={data.today}
          aiReady={data.aiReady}
          aiImages={data.aiImages}
          busy={busy}
          onBusy={setBusy}
          onChanged={onChanged}
        />
      </div>
    </Modal>
  );
}
