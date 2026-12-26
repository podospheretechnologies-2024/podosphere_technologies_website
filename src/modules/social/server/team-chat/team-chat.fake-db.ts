import { Prisma } from '@/generated/prisma/client';

/*
 * A small in-memory database for the team chat tests, so they see which rows really come back.
 * It knows only the filters these services use and throws on any other.
 */

export type Row = Record<string, unknown>;

const UNIQUE: Record<string, string[]> = {
  socialTeamChat: ['organizationId', 'kind', 'refKey'],
  socialTeamChatMember: ['chatId', 'userId'],
};

const DEFAULTS: Record<string, () => Row> = {
  socialTeamChat: () => ({ name: null, refKey: null, customerId: null, deletedAt: null }),
  socialTeamChatMember: () => ({ isAdmin: false, leftAt: null, lastReadAt: null }),
  socialTeamMessage: () => ({ deletedAt: null }),
};

export const store: Record<string, Row[]> = {};

let clock = Date.UTC(2026, 11, 26, 10);
let nextId = 0;

export function resetStore(): void {
  for (const key of Object.keys(store)) delete store[key];
  nextId = 0;
  setClock(Date.UTC(2026, 11, 26, 10));
}

/** Time of the next row. Every row is one second later than the last. */
export function setClock(time: number): void {
  clock = time;
}
const tick = () => new Date((clock += 1000));

const plain = (value: unknown) => (value instanceof Date ? value.getTime() : value);
const compare = (a: unknown, b: unknown) => (a! < b! ? -1 : a! > b! ? 1 : 0);

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, want]) => {
    if (want === undefined) return true;
    if (key === 'OR') return (want as Row[]).some((entry) => matches(row, entry));
    if (key === 'AND') return (want as Row[]).every((entry) => matches(row, entry));
    if (want === null || typeof want !== 'object' || want instanceof Date) {
      return plain(row[key] ?? null) === plain(want);
    }
    const left = plain(row[key] ?? null) as number | string | null;
    return Object.entries(want as Row).every(([op, value]) => {
      const right = plain(value) as number | string;
      if (op === 'in') return (value as unknown[]).includes(row[key]);
      if (op === 'not') return left !== right;
      if (op === 'array_contains') return (row[key] as unknown[]).includes(value);
      if (left === null) return false;
      if (op === 'gt') return left > right;
      if (op === 'gte') return left >= right;
      if (op === 'lt') return left < right;
      throw new Error(`unknown filter ${op}`);
    });
  });
}

function sorted(rows: Row[], orderBy: unknown): Row[] {
  const keys = ([] as Row[]).concat((orderBy as Row | Row[]) ?? []);
  return [...rows].sort((a, b) => {
    for (const entry of keys) {
      const [key, direction] = Object.entries(entry)[0]!;
      const result = compare(plain(a[key]), plain(b[key]));
      if (result) return direction === 'desc' ? -result : result;
    }
    return 0;
  });
}

function insert(name: string, data: Row): Row {
  const at = tick();
  const { members, ...own } = data;
  const row: Row = {
    id: `${name}-${String(++nextId).padStart(4, '0')}`,
    createdAt: at,
    ...(name === 'socialTeamChat' ? { lastMessageAt: at } : {}),
    ...(name === 'socialTeamChatMember' ? { joinedAt: at } : {}),
    ...DEFAULTS[name]?.(),
    ...own,
  };
  const unique = UNIQUE[name];
  if (
    unique?.every((key) => row[key] !== null) &&
    store[name]?.some((other) => unique.every((key) => other[key] === row[key]))
  ) {
    throw new Prisma.PrismaClientKnownRequestError('Duplicate', {
      code: 'P2002',
      clientVersion: 'test',
    });
  }
  (store[name] ??= []).push(row);
  for (const member of (members as { create: Row[] } | undefined)?.create ?? []) {
    insert('socialTeamChatMember', { ...member, chatId: row.id });
  }
  return row;
}

function model(name: string) {
  const find = ({ where = {}, orderBy, take }: Row = {}) =>
    sorted(
      (store[name] ?? []).filter((row) => matches(row, where as Row)),
      orderBy
    ).slice(0, (take as number) ?? undefined);
  return {
    findMany: async (args: Row) => find(args),
    findFirst: async (args: Row) => find(args)[0] ?? null,
    findUnique: async (args: Row) => find(args)[0] ?? null,
    count: async (args: Row) => find(args).length,
    create: async ({ data }: { data: Row }) => insert(name, data),
    createMany: async ({ data }: { data: Row[] }) => {
      for (const row of data) {
        try {
          insert(name, row);
        } catch {
          // skipDuplicates
        }
      }
      return { count: data.length };
    },
    updateMany: async ({ where, data }: { where: Row; data: Row }) => {
      const rows = find({ where });
      // As in Prisma, `undefined` leaves a field alone.
      const values = Object.entries(data).filter(([, value]) => value !== undefined);
      rows.forEach((row) => Object.assign(row, Object.fromEntries(values)));
      return { count: rows.length };
    },
    groupBy: async ({ by, where }: { by: [string]; where: Row }) => {
      const groups = new Map<unknown, Row[]>();
      for (const row of find({ where })) {
        groups.set(row[by[0]], [...(groups.get(row[by[0]]) ?? []), row]);
      }
      return [...groups].map(([value, rows]) => ({
        [by[0]]: value,
        _count: { _all: rows.length },
        _max: {
          createdAt: rows
            .map((row) => row.createdAt)
            .sort(compare)
            .at(-1),
        },
      }));
    },
  };
}

const MODELS = [
  'clientApprover',
  'socialClientMember',
  'socialClientMessage',
  'socialClientMessageRead',
  'socialCustomer',
  'socialPortalRequest',
  'socialPost',
  'socialTeamChat',
  'socialTeamChatMember',
  'socialTeamMessage',
  'user',
];

export const prisma = {
  ...Object.fromEntries(MODELS.map((name) => [name, model(name)])),
  $transaction: (steps: Promise<unknown>[]) => Promise.all(steps),
};
