import { Input } from '@/shared/components/ui/input';
import { Button } from '@/shared/components/ui/button';
import { hasLeadFilters, NO_LEAD_FILTERS, type LeadFilters } from '../../lib/leads.client';
import { leadSourceLabel } from '../../lib/lead-source';
import { Select } from './inbox-fields';

interface Option {
  id: string;
  name: string;
}

export function LeadFilterBar({
  filters,
  onChange,
  stages,
  sources,
  forms,
}: {
  filters: LeadFilters;
  onChange: (filters: LeadFilters) => void;
  stages: readonly { id: string; label: string }[];
  sources: string[];
  forms: Option[];
}) {
  const lists: {
    key: 'stage' | 'source' | 'formId';
    label: string;
    all: string;
    options: Option[];
  }[] = [
    {
      key: 'stage',
      label: 'Stage',
      all: 'All stages',
      options: stages.map(({ id, label }) => ({ id, name: label })),
    },
    {
      key: 'source',
      label: 'Source',
      all: 'All sources',
      options: sources.map((source) => ({ id: source, name: leadSourceLabel(source) })),
    },
    { key: 'formId', label: 'Lead form', all: 'All lead forms', options: forms },
  ];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        type="search"
        aria-label="Search leads"
        placeholder="Name, phone or email"
        value={filters.search}
        maxLength={120}
        onChange={(event) => onChange({ ...filters, id: '', search: event.target.value })}
        className="w-full sm:w-60"
      />
      {lists.map(
        ({ key, all, label, options }) =>
          options.length > 0 && (
            <Select
              key={key}
              aria-label={label}
              className="sm:w-auto sm:max-w-60"
              value={filters[key]}
              onChange={(event) => onChange({ ...filters, id: '', [key]: event.target.value })}
            >
              <option value="">{all}</option>
              {options.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </Select>
          )
      )}
      {hasLeadFilters(filters) && (
        <Button variant="secondary" size="sm" onClick={() => onChange(NO_LEAD_FILTERS)}>
          Clear filters
        </Button>
      )}
    </div>
  );
}
