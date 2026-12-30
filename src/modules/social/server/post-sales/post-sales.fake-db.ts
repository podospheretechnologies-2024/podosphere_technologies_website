/** A few tables in memory, for tests whose point is which rows a query touches. */
type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

const isObject = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && !(value instanceof Date);
const plain = (value: unknown) => (value instanceof Date ? value.getTime() : (value ?? null));

function fits(value: unknown, filter: unknown): boolean {
  if (!isObject(filter)) return plain(value) === plain(filter);
  if (typeof filter.path === 'string') {
    const { path, ...rest } = filter;
    const keys = String(path).replace(/^\$\./, '').split('.');
    return fits(
      keys.reduce<unknown>((at, key) => (isObject(at) ? at[key] : undefined), value),
      rest
    );
  }
  return Object.entries(filter).every(([op, wanted]) => {
    const [a, b] = [plain(value), plain(wanted)];
    if (op === 'in') return (wanted as unknown[]).map(plain).includes(a);
    if (op === 'not') return a !== b;
    if (op === 'equals') return a === b;
    if (a === null || b === null) return false;
    if (op === 'array_contains')
      return (wanted as Row[]).every((part) =>
        (value as Row[]).some((item) => Object.entries(part).every(([k, v]) => item[k] === v))
      );
    if (op === 'contains') return String(a).toLowerCase().includes(String(b).toLowerCase());
    if (op === 'gte') return a >= b;
    if (op === 'gt') return a > b;
    if (op === 'lte') return a <= b;
    if (op === 'lt') return a < b;
    throw new Error(`The fake database does not know "${op}"`);
  });
}

function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([key, filter]) => {
    if (filter === undefined) return true;
    if (key === 'OR') return (filter as Where[]).some((part) => matches(row, part));
    if (key === 'AND') return (filter as Where[]).every((part) => matches(row, part));
    // A unique key of several columns: { storeId_orderKey: { storeId, orderKey } }
    if (isObject(filter) && !(key in row) && key.includes('_')) return matches(row, filter);
    return fits(row[key], filter);
  });
}

const decimal = (value: number) => ({ toNumber: () => value });

export function fakeTable(defaults: Row = {}) {
  const rows: Row[] = [];
  let ids = 0;
  const find = (where?: Where) => rows.filter((row) => matches(row, where));
  const create = ({ data }: { data: Row }) => {
    const row = { id: `row-${++ids}`, createdAt: new Date(), ...defaults, ...data };
    rows.push(row);
    return row;
  };
  const update = (row: Row, data: Row) => Object.assign(row, data);
  /** Only the columns that were asked for, so a test sees what a query really hands over. */
  const pick = (row: Row, select?: Row) =>
    select ? Object.fromEntries(Object.keys(select).map((key) => [key, row[key]])) : row;
  return {
    rows,
    findMany: async ({ where, select }: { where?: Where; select?: Row } = {}) =>
      find(where).map((row) => pick(row, select)),
    findFirst: async ({ where }: { where?: Where }) => find(where)[0] ?? null,
    findUnique: async ({ where }: { where: Where }) => find(where)[0] ?? null,
    count: async ({ where }: { where?: Where }) => find(where).length,
    create: async (args: { data: Row }) => create(args),
    update: async ({ where, data }: { where: Where; data: Row }) => update(find(where)[0]!, data),
    updateMany: async ({ where, data }: { where: Where; data: Row }) => {
      const found = find(where);
      found.forEach((row) => update(row, data));
      return { count: found.length };
    },
    deleteMany: async ({ where }: { where?: Where }) => {
      const gone = find(where);
      rows.splice(0, rows.length, ...rows.filter((row) => !gone.includes(row)));
      return { count: gone.length };
    },
    upsert: async (args: { where: Where; update: Row; create: Row }) => {
      const row = find(args.where)[0];
      return row ? update(row, args.update) : create({ data: args.create });
    },
    groupBy: async ({
      by,
      where,
      _sum,
      _min,
    }: {
      by: string[];
      where?: Where;
      _sum?: Row;
      _min?: Row;
    }) => {
      const groups = new Map<string, Row[]>();
      for (const row of find(where)) {
        const key = JSON.stringify(by.map((column) => plain(row[column])));
        groups.set(key, [...(groups.get(key) ?? []), row]);
      }
      return [...groups.values()].map((list) => ({
        ...Object.fromEntries(by.map((column) => [column, list[0]![column] ?? null])),
        _count: { _all: list.length },
        _sum: Object.fromEntries(
          Object.keys(_sum ?? {}).map((column) => [
            column,
            decimal(list.reduce((sum, row) => sum + Number(row[column]), 0)),
          ])
        ),
        _min: Object.fromEntries(
          Object.keys(_min ?? {}).map((column) => [
            column,
            list.map((row) => row[column] as Date).sort((a, b) => a.getTime() - b.getTime())[0],
          ])
        ),
      }));
    },
  };
}
