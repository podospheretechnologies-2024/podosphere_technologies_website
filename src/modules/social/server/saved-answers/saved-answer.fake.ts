/**
 * For tests: `prisma.socialSavedAnswer` in memory, with just the filters saved-answer.ts uses.
 * Dates are compared by value, and a payload goes through JSON as it does in the database.
 */
interface FakeRow {
  id: string;
  organizationId: string;
  provider: string;
  accountId: string;
  kind: string;
  key: string;
  payload: unknown;
  readAt: Date | null;
  attemptAt: Date | null;
  lockedUntil: Date | null;
  blockedUntil: Date | null;
  lastError: string | null;
  openedAt: Date | null;
  createdAt: Date;
}

type Where = Record<string, unknown>;

const plain = (value: unknown) => (value instanceof Date ? value.getTime() : value);

function matches(row: FakeRow, where: Where): boolean {
  return Object.entries(where).every(([field, wanted]) => {
    if (wanted === undefined) return true;
    if (field === 'AND') return (wanted as Where[]).every((part) => matches(row, part));
    if (field === 'OR') return (wanted as Where[]).some((part) => matches(row, part));
    const value = plain(row[field as keyof FakeRow]);
    if (wanted === null || typeof wanted !== 'object' || wanted instanceof Date) {
      return value === plain(wanted);
    }
    return Object.entries(wanted).every(([test, raw]) => {
      if (test === 'in') return (raw as unknown[]).map(plain).includes(value);
      const other = plain(raw);
      if (test === 'not') return value !== other;
      // SQL: a comparison with null is never true.
      if (value === null || other === null) return false;
      if (test === 'startsWith') return String(value).startsWith(String(raw));
      if (test === 'lte') return (value as number) <= (other as number);
      if (test === 'lt') return (value as number) < (other as number);
      if (test === 'gte') return (value as number) >= (other as number);
      if (test === 'gt') return (value as number) > (other as number);
      throw new Error(`The fake does not know the filter "${test}".`);
    });
  });
}

export function fakeSavedAnswers() {
  const rows: FakeRow[] = [];
  const table = {
    async findUnique({ where }: { where: { provider_accountId_kind_key: Where } }) {
      const row = rows.find((one) => matches(one, where.provider_accountId_kind_key));
      return row ? { ...row } : null;
    },
    async findMany({ where = {} }: { where?: Where } = {}) {
      return rows.filter((row) => matches(row, where)).map((row) => ({ ...row }));
    },
    /** Always with `skipDuplicates`. */
    async createMany({ data }: { data: (Partial<FakeRow> & Where)[] }) {
      let count = 0;
      for (const item of data) {
        const { provider, accountId, kind, key = '' } = item;
        if (rows.some((row) => matches(row, { provider, accountId, kind, key }))) continue;
        rows.push({
          id: `saved-${rows.length + 1}`,
          payload: null,
          readAt: null,
          attemptAt: null,
          lockedUntil: null,
          blockedUntil: null,
          lastError: null,
          openedAt: null,
          createdAt: new Date(),
          ...item,
          key,
        } as FakeRow);
        count += 1;
      }
      return { count };
    },
    async updateMany({ where, data }: { where: Where; data: Partial<FakeRow> }) {
      const found = rows.filter((row) => matches(row, where));
      for (const row of found) {
        Object.assign(row, data);
        if (data.payload !== undefined) row.payload = JSON.parse(JSON.stringify(data.payload));
      }
      return { count: found.length };
    },
    async deleteMany({ where }: { where: Where }) {
      const kept = rows.filter((row) => !matches(row, where));
      const count = rows.length - kept.length;
      rows.splice(0, rows.length, ...kept);
      return { count };
    },
  };
  return { rows, table };
}
