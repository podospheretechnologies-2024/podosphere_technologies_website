'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { useAction } from '../../../hooks/use-ai-team';
import { addCompetitorTo } from '../../../lib/research-data.client';
import { Problem, TextField } from '../../ai-team/team-ui';
import { PHONE_FIELD } from '../data/add-source';

interface AddCompetitorProps {
  clientId: string;
  canRead: boolean;
  onChanged: () => Promise<unknown>;
}

export function AddCompetitor({ clientId, canRead, onChanged }: AddCompetitorProps) {
  const [value, setValue] = useState('');
  const [added, setAdded] = useState<string | null>(null);
  const { busy, error, run } = useAction<'add'>();

  async function add() {
    setAdded(null);
    const name = value.trim();
    await run('add', async () => {
      const { note } = await addCompetitorTo(clientId, name);
      setValue('');
      setAdded(note ?? `${name} was added.`);
      // It is saved; a list that does not load again must not look like it was not.
      await onChanged().catch(() => undefined);
    });
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (value.trim() && !busy) void add();
      }}
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <TextField
          label="Instagram name or website"
          value={value}
          onChange={setValue}
          placeholder="@brandname or brand.com"
          className={`flex-1 sm:max-w-md ${PHONE_FIELD}`}
        />
        <Button type="submit" disabled={busy !== null || !value.trim()}>
          {busy ? 'Reading…' : 'Add'}
        </Button>
      </div>
      <p className="text-muted-foreground text-xs">
        An Instagram name goes into the table, a website is read when the report is made. Start an
        Instagram name with @.
      </p>
      {!canRead && (
        <p className="text-warning text-sm">
          Connect one Instagram business or creator account first. Other accounts are read through
          it. Websites work without one.
        </p>
      )}
      <p role="status" className="text-muted-foreground text-sm break-words empty:hidden">
        {added}
      </p>
      <Problem>{error}</Problem>
    </form>
  );
}
