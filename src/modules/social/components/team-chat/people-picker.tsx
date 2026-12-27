'use client';

import { Search } from 'lucide-react';
import { useState } from 'react';
import type { TeamPerson } from '../../types/team-chat';
import { ChatPersonAvatar } from './chat-person-avatar';

const ROLES: Record<TeamPerson['role'], string> = {
  OWNER: 'Owner',
  ADMIN: 'Admin',
  MEMBER: 'Member',
};

export function PersonLine({ person, detail }: { person: TeamPerson; detail?: string }) {
  return (
    <>
      <ChatPersonAvatar id={person.id} name={person.name} kind="person" size="sm" />
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate text-sm font-medium">{person.name}</span>
        <span className="text-muted-foreground block truncate text-xs">
          {detail ?? ROLES[person.role]}
        </span>
      </span>
    </>
  );
}

/** A searchable list of teammates: pick one, or tick several when `picked` is given. */
export function PeoplePicker({
  people,
  picked,
  disabled,
  onPick,
}: {
  people: TeamPerson[];
  picked?: string[];
  disabled?: boolean;
  onPick: (id: string) => void;
}) {
  const [search, setSearch] = useState('');
  const wanted = search.trim().toLowerCase();
  const found = people.filter((person) => person.name.toLowerCase().includes(wanted));
  const row = 'hover:bg-surface-muted flex w-full items-center gap-3 rounded-lg px-2 py-2';

  return (
    <div className="space-y-2">
      <label className="border-border focus-within:border-primary flex h-9 items-center gap-2 rounded-lg border px-3">
        <Search className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          // In a form, Enter here must not save it.
          onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()}
          placeholder="Search people"
          aria-label="Search people"
          className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
      </label>
      <ul aria-label="People" className="max-h-64 overflow-y-auto">
        {found.map((person) => (
          <li key={person.id}>
            {picked ? (
              <label className={`${row} cursor-pointer`}>
                <input
                  type="checkbox"
                  checked={picked.includes(person.id)}
                  disabled={disabled}
                  onChange={() => onPick(person.id)}
                  className="accent-primary size-4 shrink-0"
                />
                <PersonLine person={person} />
              </label>
            ) : (
              <button
                type="button"
                disabled={disabled}
                onClick={() => onPick(person.id)}
                className={`${row} disabled:opacity-60`}
              >
                <PersonLine person={person} />
              </button>
            )}
          </li>
        ))}
        {found.length === 0 && (
          <li className="text-muted-foreground px-2 py-4 text-sm">
            {people.length === 0 ? 'Nobody to pick.' : 'Nobody matches.'}
          </li>
        )}
      </ul>
    </div>
  );
}
