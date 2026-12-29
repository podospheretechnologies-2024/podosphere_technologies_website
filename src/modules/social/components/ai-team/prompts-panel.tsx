'use client';

import { useState } from 'react';
import { AI_TEAM_ROLE_INFO } from '../../config/ai-team';
import { useTeamPrompts } from '../../hooks/use-ai-team';
import { errorText } from '../../lib/ai-team.client';
import { CopyButton, Empty } from '../growth/growth-ui';
import { Problem } from './team-ui';

/** The real instructions of each role, so the team can learn how to write their own. */
export function PromptsPanel({ clientId }: { clientId: string }) {
  const [open, setOpen] = useState(false);
  const { data, error } = useTeamPrompts(clientId, open);
  return (
    <details
      className="border-border bg-surface rounded-xl border"
      onToggle={(event) => {
        // A block inside it opens and closes too.
        if (event.target === event.currentTarget) setOpen(event.currentTarget.open);
      }}
    >
      <summary className="cursor-pointer px-4 py-3 text-base font-semibold">
        See how each role is told to work
        <span className="text-muted-foreground block text-sm font-normal">
          The real prompts. Read them to learn how to ask an AI for good work.
        </span>
      </summary>
      <div className="border-border space-y-3 border-t p-4">
        {error && <Problem>Could not load the prompts. {errorText(error)}</Problem>}
        {!data && !error && <Empty>Loading the prompts…</Empty>}
        {data?.length === 0 && <Empty>No prompts to show.</Empty>}
        {data?.map((prompt, index) => (
          <details key={`${prompt.role}:${index}`} className="border-border rounded-lg border">
            <summary className="cursor-pointer px-3 py-2 text-sm font-medium break-words">
              {AI_TEAM_ROLE_INFO[prompt.role].name}: {prompt.title}
            </summary>
            <div className="border-border space-y-2 border-t p-3">
              <CopyButton label="Copy the prompt" text={prompt.text} />
              <p className="max-h-96 overflow-y-auto text-sm break-words whitespace-pre-wrap">
                {prompt.text}
              </p>
            </div>
          </details>
        ))}
      </div>
    </details>
  );
}
