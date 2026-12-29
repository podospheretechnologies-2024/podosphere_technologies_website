'use client';

import { CalendarRange, MessageSquareText, Palette, SearchCheck, Telescope } from 'lucide-react';
import { Button } from '@/shared/components/ui/button';
import { AI_TEAM_ROLE_INFO, AI_TEAM_ROLES, type AiTeamRole } from '../../config/ai-team';
import { ROLE_STATES } from '../../lib/ai-team.client';
import type { AiTeamRoleState, AiTeamWaiting } from '../../types/ai-team';
import { Panel, Pill } from '../growth/growth-ui';

const ROLE_ICONS = {
  RESEARCHER: Telescope,
  PLANNER: CalendarRange,
  MAKER: Palette,
  REVIEWER: SearchCheck,
  CLIENT_HELPER: MessageSquareText,
} satisfies Record<AiTeamRole, unknown>;

/** Who does what now, in the order of the work. */
export function TeamStrip({
  roles,
  onOpen,
}: {
  roles: readonly AiTeamRoleState[];
  onOpen: (role: AiTeamRole) => void;
}) {
  return (
    <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      {AI_TEAM_ROLES.map((role, index) => {
        const { name, does } = AI_TEAM_ROLE_INFO[role];
        const now = roles.find((item) => item.role === role);
        const state = ROLE_STATES[now?.state ?? 'idle'];
        const Icon = ROLE_ICONS[role];
        return (
          <li key={role} className="min-w-0">
            <button
              type="button"
              onClick={() => onOpen(role)}
              className="border-border bg-surface hover:border-primary focus-visible:outline-primary flex h-full w-full flex-col gap-2 rounded-xl border p-4 text-left transition focus-visible:outline-2"
            >
              <span className="flex w-full flex-wrap items-center gap-2">
                <Icon aria-hidden className="text-muted-foreground size-4 shrink-0" />
                <span className="text-sm font-semibold">
                  {index + 1}. {name}
                </span>
                <span className="ml-auto">
                  <Pill tone={state.tone}>{state.label}</Pill>
                </span>
              </span>
              <span className="text-muted-foreground text-xs">{does}</span>
              {/* Two lines are kept free, so the cards do not jump while the text changes. */}
              <span className="mt-auto line-clamp-3 min-h-10 text-sm break-words">{now?.line}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

const WAITING_ACTIONS: Record<AiTeamRole, string> = {
  RESEARCHER: 'Go to the research',
  PLANNER: 'Go to the plan',
  MAKER: 'Go to the posts',
  REVIEWER: 'See the mistakes',
  CLIENT_HELPER: 'Go to the message',
};

/** What only a person can do now, most urgent first. */
export function WaitingPanel({
  waiting,
  onOpen,
}: {
  waiting: readonly AiTeamWaiting[];
  onOpen: (role: AiTeamRole) => void;
}) {
  return (
    <Panel title={waiting.length > 0 ? `Waiting for you (${waiting.length})` : 'Waiting for you'}>
      {waiting.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nothing waits for you right now.</p>
      ) : (
        <ul className="divide-border divide-y">
          {waiting.map(({ role, text }, index) => (
            <li
              key={`${role}:${index}`}
              className="flex flex-col gap-2 py-2.5 first:pt-0 last:pb-0 sm:flex-row sm:items-center"
            >
              <p className="min-w-0 flex-1 text-sm break-words">
                <span className="text-muted-foreground">{AI_TEAM_ROLE_INFO[role].name}: </span>
                {text}
              </p>
              <Button
                size="sm"
                variant="secondary"
                className="self-start"
                onClick={() => onOpen(role)}
              >
                {WAITING_ACTIONS[role]}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
