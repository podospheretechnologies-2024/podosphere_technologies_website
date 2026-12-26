'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { Modal } from '@/shared/components/ui/modal';
import { TEAM_GROUP_MAX_MEMBERS, TEAM_GROUP_NAME_MAX_LENGTH } from '../../config/team-chat';
import { errorText } from '../../lib/inbox.client';
import { changeGroup, leaveGroup, peopleCount, toggled } from '../../lib/team-chat.client';
import type { TeamChatMemberItem, TeamChatPage, TeamPerson } from '../../types/team-chat';
import { ErrorLine } from '../inbox/inbox-fields';
import { PeoplePicker, PersonLine } from './people-picker';

interface MembersDialogProps {
  open: boolean;
  chat: TeamChatPage['chat'];
  meId?: string;
  people: TeamPerson[];
  onClose: () => void;
  onChanged: () => void;
  onLeft: () => void;
}

export function MembersDialog({ open, chat, onClose, ...props }: MembersDialogProps) {
  return (
    <Modal
      open={open}
      title={chat.title}
      description={`${peopleCount(chat.members.length)} in this group`}
      onClose={onClose}
    >
      {open && <Members chat={chat} {...props} />}
    </Modal>
  );
}

function memberDetail(member: TeamChatMemberItem, meId?: string): string | undefined {
  if (member.gone) return 'No longer in this workspace';
  const parts = [member.id === meId && 'You', member.isAdmin && 'Can manage this group'];
  return parts.filter(Boolean).join(' · ') || undefined;
}

function Members({
  chat,
  meId,
  people,
  onChanged,
  onLeft,
}: Omit<MembersDialogProps, 'open' | 'onClose'>) {
  const [name, setName] = useState(chat.title);
  const [picked, setPicked] = useState<string[]>([]);
  /** Asks once more before someone goes: a member's id. */
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const newPeople = people.filter(({ id }) => !chat.members.some((member) => member.id === id));
  const tooMany = chat.members.length + picked.length > TEAM_GROUP_MAX_MEMBERS;
  const newName = name.trim();

  async function run(action: () => Promise<unknown>, done: () => void) {
    setBusy(true);
    setError(null);
    try {
      await action();
      done();
    } catch (err) {
      setError(errorText(err, 'Could not change the group.'));
    } finally {
      setBusy(false);
    }
  }

  function rename(event: FormEvent) {
    event.preventDefault();
    if (busy || !newName || newName === chat.title) return;
    void run(() => changeGroup(chat.id, { name: newName }), onChanged);
  }

  function takeOut(member: TeamChatMemberItem) {
    if (member.id === meId) return void run(() => leaveGroup(chat.id), onLeft);
    void run(
      () => changeGroup(chat.id, { remove: [member.id] }),
      () => {
        setAsking(null);
        onChanged();
      }
    );
  }

  return (
    <div className="space-y-5">
      {error && <ErrorLine>{error}</ErrorLine>}
      {chat.canManage && (
        <form onSubmit={rename} className="flex gap-2">
          <Input
            value={name}
            maxLength={TEAM_GROUP_NAME_MAX_LENGTH}
            aria-label="Group name"
            onChange={(event) => setName(event.target.value)}
          />
          <Button
            type="submit"
            variant="secondary"
            disabled={busy || !newName || newName === chat.title}
          >
            Rename
          </Button>
        </form>
      )}

      <ul aria-label="Members" className="space-y-1">
        {chat.members.map((member) => {
          const isMe = member.id === meId;
          return (
            <li key={member.id} className="flex flex-wrap items-center gap-3 px-2 py-1.5">
              <PersonLine person={member} detail={memberDetail(member, meId)} />
              {asking === member.id ? (
                <span className="flex w-full flex-wrap items-center justify-end gap-2 text-xs">
                  <span>
                    {isMe
                      ? 'Leave? You will not see this group any more.'
                      : `Remove ${member.name}?`}
                  </span>
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={busy}
                    onClick={() => takeOut(member)}
                  >
                    {isMe ? 'Yes, leave' : 'Yes, remove'}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busy}
                    onClick={() => setAsking(null)}
                  >
                    Cancel
                  </Button>
                </span>
              ) : (
                (isMe || chat.canManage) && (
                  <Button
                    variant="danger-ghost"
                    size="sm"
                    disabled={busy}
                    aria-label={isMe ? 'Leave group' : `Remove ${member.name}`}
                    onClick={() => setAsking(member.id)}
                  >
                    {isMe ? 'Leave' : 'Remove'}
                  </Button>
                )
              )}
            </li>
          );
        })}
      </ul>

      {chat.canManage && newPeople.length > 0 && (
        <section className="border-border space-y-2 border-t pt-4">
          <h3 className="text-sm font-semibold">Add people</h3>
          <p className="text-muted-foreground text-xs">They can read all earlier messages.</p>
          <PeoplePicker
            people={newPeople}
            picked={picked}
            disabled={busy}
            onPick={(id) => setPicked((current) => toggled(current, id))}
          />
          {tooMany && (
            <ErrorLine>A group can have up to {TEAM_GROUP_MAX_MEMBERS} people.</ErrorLine>
          )}
          <Button
            size="sm"
            disabled={busy || tooMany || picked.length === 0}
            onClick={() =>
              void run(
                () => changeGroup(chat.id, { add: picked }),
                () => {
                  setPicked([]);
                  onChanged();
                }
              )
            }
          >
            {picked.length > 0 ? `Add ${picked.length}` : 'Add'}
          </Button>
        </section>
      )}
    </div>
  );
}
