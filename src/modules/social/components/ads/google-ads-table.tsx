'use client';

import { useState, type ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Card } from '@/shared/components/ui/card';

const TABLE_PREVIEW = 10;

export function money(value: number, currency: string) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(value);
}

export const count = (value: number) => new Intl.NumberFormat('en-IN').format(Math.round(value));

export interface GoogleAdsColumn<T> {
  label: string;
  cell: (row: T) => ReactNode;
  /** Numbers stand right, text stands left. */
  text?: boolean;
}

/** One table of the Google Ads tab: the first rows, the rest behind a button. */
export function GoogleAdsTable<T>({
  title,
  rows,
  rowKey,
  columns,
  note,
}: {
  title: string;
  rows: T[];
  rowKey: (row: T, index: number) => string;
  columns: GoogleAdsColumn<T>[];
  note?: string | null;
}) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? rows : rows.slice(0, TABLE_PREVIEW);
  const place = (column: GoogleAdsColumn<T>) => (column.text ? '' : 'text-right');
  return (
    <Card className="space-y-3 overflow-hidden">
      <h3 className="text-foreground text-sm font-semibold">
        {title} <span className="text-muted-foreground font-normal">({rows.length})</span>
      </h3>
      {note && <p className="text-muted-foreground text-xs">{note}</p>}
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nothing in this date range.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead className="text-muted-foreground text-xs">
              <tr>
                {columns.map((column) => (
                  <th
                    key={column.label}
                    className={`py-1.5 pr-3 font-medium last:pr-0 ${place(column)}`}
                  >
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((row, index) => (
                <tr key={rowKey(row, index)} className="border-border border-t">
                  {columns.map((column) => (
                    <td
                      key={column.label}
                      className={`max-w-[280px] py-2 pr-3 last:pr-0 ${place(column)}`}
                    >
                      {column.cell(row)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > TABLE_PREVIEW && (
        <Button
          size="sm"
          variant="secondary"
          className="w-full"
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? 'Show less' : `Show all ${rows.length}`}
        </Button>
      )}
    </Card>
  );
}

export function StatusPill({ status }: { status: string }) {
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
        status === 'ACTIVE' ? 'bg-[#E6F4EA] text-[#137333]' : 'bg-[#F1F3F4] text-[#5F6368]'
      }`}
    >
      {status === 'ACTIVE' ? 'Active' : status.toLowerCase()}
    </span>
  );
}

export function NameCell({
  name,
  sub,
  onClick,
}: {
  name: string;
  sub?: string | null;
  onClick?: () => void;
}) {
  return (
    <>
      <p className="text-foreground truncate font-medium">
        {onClick ? (
          <button
            type="button"
            className="text-left text-[#1877F2] hover:underline"
            onClick={onClick}
          >
            {name}
          </button>
        ) : (
          name
        )}
      </p>
      {sub ? <p className="text-muted-foreground truncate text-xs">{sub}</p> : null}
    </>
  );
}
