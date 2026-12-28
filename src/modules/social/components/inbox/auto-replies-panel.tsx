'use client';

import { Button } from '@/shared/components/ui/button';
import { EmptyState } from '@/shared/components/ui/empty-state';
import { useInboxAutoReplies, useInboxMembers } from '../../hooks/use-inbox';
import { assignableMembers } from '../../lib/inbox-access';
import {
  errorText,
  loadInboxAutoReplies,
  saveInboxAutoSettings,
  toAutoSettingsInput,
} from '../../lib/inbox.client';
import type { SaveInboxAutoSettingsInput } from '../../types/inbox';
import { AutoActivityCard } from './auto-activity-card';
import { AutoReplyTest } from './auto-reply-test';
import { AutoRulesCard } from './auto-rules-card';
import { AutoSettingsCard } from './auto-settings-card';
import { AutoStatusCard } from './auto-status-card';

export function AutoRepliesPanel() {
  const { data: overview, error, mutate, hasClient } = useInboxAutoReplies();
  const { data: members = [] } = useInboxMembers();

  if (!hasClient) {
    return (
      <EmptyState
        title="Pick one client at the top to set its auto replies"
        description="Every client has its own rules, working hours and on/off switch."
      />
    );
  }
  if (!overview) {
    return error ? (
      <EmptyState
        title="Could not load auto replies"
        description={errorText(error, 'Something went wrong')}
        action={
          <Button variant="secondary" onClick={() => void mutate()}>
            Try again
          </Button>
        }
      />
    ) : (
      <p role="status" className="text-muted-foreground py-10 text-center text-sm">
        Loading auto replies…
      </p>
    );
  }

  const { clientId } = overview;

  /** Changes only what is given, on top of what is stored now. */
  async function saveSettings(change: Partial<SaveInboxAutoSettingsInput>) {
    const latest = await loadInboxAutoReplies(clientId);
    const saved = await saveInboxAutoSettings(clientId, {
      ...toAutoSettingsInput(latest.settings),
      ...change,
    });
    await mutate(saved, { revalidate: false });
  }

  const refresh = async () => void (await mutate());

  return (
    <div key={clientId} className="space-y-4">
      {!overview.canEdit && (
        <p className="text-muted-foreground text-sm">
          You can look at these settings. Only admins can change them.
        </p>
      )}
      <AutoStatusCard overview={overview} onSwitch={(enabled) => saveSettings({ enabled })} />
      <AutoRulesCard overview={overview} onChanged={refresh} />
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <AutoReplyTest clientId={clientId} posts={overview.posts} />
        <AutoActivityCard items={overview.recent} />
      </div>
      <AutoSettingsCard
        settings={overview.settings}
        canEdit={overview.canEdit}
        members={assignableMembers(members, [clientId])}
        onSave={saveSettings}
      />
    </div>
  );
}
