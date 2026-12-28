'use client';

import dayjs from 'dayjs';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input, inputClass } from '@/shared/components/ui/input';
import { Modal } from '@/shared/components/ui/modal';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { cn } from '@/shared/lib/cn';
import {
  AUDIO_REMINDER,
  TREND_KINDS,
  TREND_NOTE_MAX_LENGTH,
  TREND_REGIONS,
  TREND_TITLE_MAX_LENGTH,
} from '../../config/trends';
import { addTrend, errorText, type AddTrendInput } from '../../lib/trends.client';
import { ErrorLine } from '../growth/growth-ui';

interface AddTrendDialogProps {
  open: boolean;
  clientId: string;
  clientName: string;
  onClose: () => void;
  onAdded: () => void;
}

export function AddTrendDialog({ open, clientId, clientName, ...props }: AddTrendDialogProps) {
  return (
    <Modal
      open={open}
      title="Add a trend"
      description={`Something you saw, for ${clientName} only. For example a reel format or a song in the Instagram app.`}
      onClose={props.onClose}
    >
      {open && <AddTrendForm clientId={clientId} {...props} />}
    </Modal>
  );
}

function AddTrendForm({
  clientId,
  onClose,
  onAdded,
}: Pick<AddTrendDialogProps, 'clientId' | 'onClose' | 'onAdded'>) {
  const today = dayjs().format('YYYY-MM-DD');
  const [values, setValues] = useState<AddTrendInput>({
    title: '',
    link: '',
    date: today,
    kind: 'FORMAT',
    region: 'UNKNOWN',
    note: '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const update = (changes: Partial<AddTrendInput>) =>
    setValues((current) => ({ ...current, ...changes }));

  async function submit() {
    setSaving(true);
    setError(null);
    try {
      await addTrend(clientId, values);
      onAdded();
    } catch (saveError) {
      setError(errorText(saveError));
      setSaving(false);
    }
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label className="block space-y-1.5 text-sm font-medium">
        <span>Name</span>
        <Input
          value={values.title}
          onChange={(event) => update({ title: event.target.value })}
          maxLength={TREND_TITLE_MAX_LENGTH}
          placeholder="e.g. Before and after with a hard cut"
          required
        />
      </label>
      <label className="block space-y-1.5 text-sm font-medium">
        <span>Link to an example</span>
        <Input
          type="url"
          value={values.link}
          onChange={(event) => update({ link: event.target.value })}
          placeholder="https://www.instagram.com/reel/..."
          required
        />
      </label>
      <div className="space-y-1.5">
        <p className="text-sm font-medium">What is it?</p>
        <SegmentedControl
          label="Kind"
          options={TREND_KINDS}
          value={values.kind}
          onChange={(kind) => update({ kind })}
        />
        {values.kind === 'AUDIO' && <p className="text-warning text-xs">{AUDIO_REMINDER}</p>}
      </div>
      <div className="space-y-1.5">
        <p className="text-sm font-medium">Where is it rising?</p>
        <SegmentedControl
          label="Region"
          options={TREND_REGIONS}
          value={values.region}
          onChange={(region) => update({ region })}
        />
      </div>
      <label className="block space-y-1.5 text-sm font-medium">
        <span className="block">Seen on</span>
        <Input
          type="date"
          value={values.date}
          max={today}
          onChange={(event) => update({ date: event.target.value })}
          className="sm:w-48"
          required
        />
      </label>
      <label className="block space-y-1.5 text-sm font-medium">
        <span>Note (optional)</span>
        <textarea
          value={values.note}
          onChange={(event) => update({ note: event.target.value })}
          maxLength={TREND_NOTE_MAX_LENGTH}
          rows={3}
          className={cn(inputClass, 'h-auto resize-y py-2 font-normal')}
        />
      </label>
      <ErrorLine error={error} />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={saving || !values.title.trim() || !values.link.trim() || !values.date}
        >
          {saving ? 'Saving…' : 'Add trend'}
        </Button>
      </div>
    </form>
  );
}
