'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { Modal } from '@/shared/components/ui/modal';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { TEAM_GROUP_MAX_MEMBERS, TEAM_GROUP_NAME_MAX_LENGTH } from '../../config/team-chat';
import { errorText } from '../../lib/inbox.client';
import { toggled, type NewTeamChat } from '../../lib/team-chat.client';
import type { TeamPerson } from '../../types/team-chat';
import { ErrorLine, Field } from '../inbox/inbox-fields';
import { PeoplePicker } from './people-picker';

const KINDS = [
  { value: 'DIRECT', label: 'Message' },
  { value: 'GROUP', label: 'Group' },
] as const;

interface NewChatDialogProps {
  open: boolean;
  people: TeamPerson[];
  onClose: () => void;
  /** Creates the chat and opens it. */
  onCreate: (input: NewTeamChat) => Promise<void>;
}

export function NewChatDialog({ open, onClose, ...props }: NewChatDialogProps) {
  return (
    <Modal
      open={open}
      title="New chat"
      description="Clients never see chats inside your team."
      onClose={onClose}
    >
      {/* Mounted while open, so every new chat starts empty. */}
      {open && <NewChatForm {...props} />}
    </Modal>
  );
}

function NewChatForm({ people, onCreate }: Pick<NewChatDialogProps, 'people' | 'onCreate'>) {
  const [kind, setKind] = useState<NewTeamChat['kind']>('DIRECT');
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tooMany = picked.length + 1 > TEAM_GROUP_MAX_MEMBERS;

  async function create(input: NewTeamChat) {
    setBusy(true);
    setError(null);
    try {
      await onCreate(input);
    } catch (err) {
      setError(errorText(err, 'Could not start the chat.'));
      setBusy(false);
    }
  }

  function createGroup(event: FormEvent) {
    event.preventDefault();
    if (busy || tooMany || !name.trim() || picked.length === 0) return;
    void create({ kind: 'GROUP', name: name.trim(), userIds: picked });
  }

  return (
    <div className="space-y-4">
      <SegmentedControl
        label="Kind of chat"
        options={KINDS}
        value={kind}
        onChange={setKind}
        disabled={busy}
      />
      {error && <ErrorLine>{error}</ErrorLine>}
      {kind === 'DIRECT' ? (
        <PeoplePicker
          key="direct"
          people={people}
          disabled={busy}
          onPick={(userId) => void create({ kind: 'DIRECT', userId })}
        />
      ) : (
        <form onSubmit={createGroup} className="space-y-4">
          <Field label="Group name">
            <Input
              value={name}
              maxLength={TEAM_GROUP_NAME_MAX_LENGTH}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <PeoplePicker
            key="group"
            people={people}
            picked={picked}
            disabled={busy}
            onPick={(id) => setPicked((current) => toggled(current, id))}
          />
          {tooMany && (
            <ErrorLine>A group can have up to {TEAM_GROUP_MAX_MEMBERS} people, with you.</ErrorLine>
          )}
          <Button
            type="submit"
            className="w-full"
            disabled={busy || tooMany || !name.trim() || picked.length === 0}
          >
            {busy
              ? 'Creating…'
              : picked.length > 0
                ? `Create group with ${picked.length}`
                : 'Create group'}
          </Button>
        </form>
      )}
    </div>
  );
}
