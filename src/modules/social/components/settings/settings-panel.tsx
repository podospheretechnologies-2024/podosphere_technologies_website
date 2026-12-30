'use client';

import Link from 'next/link';
import { useState } from 'react';
import { cn } from '@/shared/lib/cn';
import { SOCIAL_BASE_PATH } from '../../config/navigation';
import { useWorkspaceRole } from '../shell/workspace-role-context';
import { ChatAssignCard } from './chat-assign-card';
import { DeletionRequestsCard } from './deletion-requests-card';
import { HashtagGroupsCard } from './hashtag-groups-card';
import { OpsPortalCard } from './ops-portal-card';
import { SignaturesCard } from './signatures-card';
import { TagsCard } from './tags-card';
import { TemplatesCard } from './templates-card';

type SettingsTab =
  | 'sets'
  | 'signatures'
  | 'tags'
  | 'hashtags'
  | 'assign'
  | 'operations'
  | 'deletion';

const tabs: { id: SettingsTab; label: string; description: string }[] = [
  {
    id: 'sets',
    label: 'Sets',
    description: 'Manage your content sets for easy reuse across posts.',
  },
  {
    id: 'signatures',
    label: 'Signatures',
    description: 'Reusable text blocks appended to your posts.',
  },
  { id: 'tags', label: 'Tags', description: 'Organize posts with colored tags.' },
  {
    id: 'hashtags',
    label: 'Hashtags',
    description: 'Saved hashtag groups to drop into posts from the composer.',
  },
  {
    id: 'assign',
    label: 'Who gets new chats',
    description: 'Share new chats and leads out in the team, and choose who sees them.',
  },
  {
    id: 'operations',
    label: 'Operations portal',
    description: 'Share clients and activity with your agency Operations portal.',
  },
  {
    id: 'deletion',
    label: 'Data deletion',
    description: 'Requests from the public data deletion page. You decide what happens.',
  },
];

const ADMIN_TABS: SettingsTab[] = ['assign', 'operations', 'deletion'];

const externalLinks = [
  { href: `${SOCIAL_BASE_PATH}/automation`, label: 'Webhooks' },
  { href: `${SOCIAL_BASE_PATH}/automation`, label: 'Auto Post' },
  { href: '/dashboard/team', label: 'Team & access' },
];

export function SettingsPanel({ initialTab }: { initialTab?: string }) {
  const { canManageCampaigns } = useWorkspaceRole();
  const visibleTabs = tabs.filter((entry) => !ADMIN_TABS.includes(entry.id) || canManageCampaigns);
  const [tab, setTab] = useState<SettingsTab>(
    () => visibleTabs.find((entry) => entry.id === initialTab)?.id ?? 'sets'
  );
  const active = tabs.find((entry) => entry.id === tab)!;

  return (
    <div className="flex min-h-[70vh] gap-px overflow-hidden rounded-xl">
      <aside className="bg-surface-muted/40 border-border w-56 shrink-0 border-r p-4">
        <nav className="space-y-1">
          {visibleTabs.map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => setTab(entry.id)}
              className={cn(
                'flex w-full items-center rounded-lg px-3 py-2.5 text-left text-sm font-medium transition',
                tab === entry.id
                  ? 'bg-surface text-foreground border-primary border-l-2'
                  : 'text-muted-foreground hover:bg-surface hover:text-foreground'
              )}
            >
              {entry.label}
            </button>
          ))}
          <div className="border-border my-3 border-t" />
          {externalLinks.map((link) => (
            <Link
              key={link.label}
              href={link.href}
              className="text-muted-foreground hover:bg-surface hover:text-foreground flex w-full items-center rounded-lg px-3 py-2.5 text-sm font-medium transition"
            >
              {link.label}
            </Link>
          ))}
        </nav>
      </aside>
      <div className="min-w-0 flex-1 space-y-4 p-5">
        <div>
          <h2 className="text-lg font-semibold">
            {active.label}
            {tab === 'sets' && ' (templates)'}
          </h2>
          <p className="text-muted-foreground mt-1 text-sm">{active.description}</p>
        </div>
        {tab === 'sets' && <TemplatesCard />}
        {tab === 'signatures' && <SignaturesCard />}
        {tab === 'tags' && <TagsCard />}
        {tab === 'hashtags' && <HashtagGroupsCard />}
        {tab === 'assign' && canManageCampaigns && <ChatAssignCard />}
        {tab === 'operations' && canManageCampaigns && <OpsPortalCard />}
        {tab === 'deletion' && canManageCampaigns && <DeletionRequestsCard />}
      </div>
    </div>
  );
}
