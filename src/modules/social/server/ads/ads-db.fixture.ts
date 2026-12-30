/**
 * For tests: the few tables of the Ads pages in memory, with the filters that the code uses. Unknown
 * filters throw, so a test never passes because something was ignored.
 */
type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

const plain = (value: unknown) => (value instanceof Date ? value.getTime() : value);

function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([field, wanted]) => {
    if (wanted === undefined) return true;
    if (field === 'AND') return (wanted as Where[]).every((part) => matches(row, part));
    if (field === 'OR') return (wanted as Where[]).some((part) => matches(row, part));
    if (!(field in row)) throw new Error(`The fake table has no column "${field}".`);
    const value = plain(row[field]);
    if (wanted === null || typeof wanted !== 'object' || wanted instanceof Date) {
      return value === plain(wanted);
    }
    return Object.entries(wanted).every(([test, raw]) => {
      if (test === 'in') return (raw as unknown[]).map(plain).includes(value);
      if (test === 'not') return value !== plain(raw);
      if (value === null) return false;
      const [a, b] = [Number(value), Number(plain(raw))];
      if (test === 'gte') return a >= b;
      if (test === 'gt') return a > b;
      if (test === 'lte') return a <= b;
      if (test === 'lt') return a < b;
      throw new Error(`The fake does not know the filter "${test}".`);
    });
  });
}

let ids = 0;

function table(defaults: Row, unique: string[], touched?: string) {
  const rows: Row[] = [];
  const touch = (data: Row) => (touched && !(touched in data) ? { [touched]: new Date() } : {});
  const write = (row: Row, data: Row) => {
    for (const [key, value] of Object.entries({ ...touch(data), ...data })) {
      if (value === undefined) continue;
      if (!(key in defaults)) throw new Error(`The fake table has no column "${key}".`);
      row[key] =
        value && typeof value === 'object' && !(value instanceof Date)
          ? JSON.parse(JSON.stringify(value))
          : value;
    }
    return row;
  };
  const add = (data: Row) => {
    const row = write({ id: `row-${(ids += 1)}`, ...defaults }, data);
    if ('createdAt' in defaults && !row.createdAt) row.createdAt = new Date();
    rows.push(row);
    return row;
  };
  const flat = (where: Where): Where => {
    const [key, value] = Object.entries(where)[0];
    return key.includes('_') ? (value as Where) : where;
  };
  const find = (where?: Where) => rows.filter((row) => matches({ id: null, ...row }, where));
  const sorted = (list: Row[], orderBy?: Record<string, 'asc' | 'desc'>) => {
    if (!orderBy) return list;
    const [[field, way]] = Object.entries(orderBy);
    const sign = way === 'desc' ? -1 : 1;
    return [...list].sort((a, b) => (plain(a[field])! < plain(b[field])! ? -sign : sign));
  };
  return {
    rows,
    async findMany({ where, orderBy, take }: Row = {}) {
      return sorted(find(where as Where), orderBy as never)
        .slice(0, (take as number) ?? Infinity)
        .map((row) => ({ ...row }));
    },
    async findFirst(args: Row = {}) {
      return (await this.findMany({ ...args, take: 1 }))[0] ?? null;
    },
    async findUnique({ where }: { where: Where }) {
      return this.findFirst({ where: flat(where) });
    },
    async createMany({ data }: { data: Row[] }) {
      let count = 0;
      for (const item of data) {
        const same = Object.fromEntries(unique.map((key) => [key, item[key] ?? defaults[key]]));
        if (find(same).length > 0) continue;
        add(item);
        count += 1;
      }
      return { count };
    },
    async create({ data }: { data: Row }) {
      return { ...add(data) };
    },
    async updateMany({ where, data }: { where?: Where; data: Row }) {
      const found = find(where);
      for (const row of found) write(row, data);
      return { count: found.length };
    },
    async update({ where, data }: { where: Where; data: Row }) {
      const [row] = find(flat(where));
      if (!row) throw new Error('No such row');
      return { ...write(row, data) };
    },
    async upsert({ where, create, update }: { where: Where; create: Row; update: Row }) {
      const [row] = find(flat(where));
      return { ...(row ? write(row, update) : add(create)) };
    },
    async deleteMany({ where }: { where?: Where } = {}) {
      const gone = new Set(find(where));
      rows.splice(0, rows.length, ...rows.filter((row) => !gone.has(row)));
      return { count: gone.size };
    },
    async groupBy({ by, where, _sum = {}, _count, orderBy }: Row) {
      const groups = new Map<string, Row[]>();
      for (const row of find(where as Where)) {
        const key = JSON.stringify((by as string[]).map((field) => plain(row[field])));
        groups.set(key, [...(groups.get(key) ?? []), row]);
      }
      const answer = [...groups.values()].map((group) => ({
        ...Object.fromEntries((by as string[]).map((field) => [field, group[0][field]])),
        // As SQL: nulls are left out, and only nulls give null.
        _sum: Object.fromEntries(
          Object.keys(_sum as Row).map((field) => {
            const values = group.map((row) => row[field]).filter((value) => value !== null);
            return [
              field,
              values.length ? values.reduce((a: number, b) => a + Number(b), 0) : null,
            ];
          })
        ),
        _count: _count && {
          _all: group.length,
          linkClicks: group.filter((row) => row.linkClicks !== null).length,
        },
      }));
      return sorted(answer as Row[], orderBy as never);
    },
  };
}

export function fakeAdsDb() {
  const nothing = (...fields: string[]) => Object.fromEntries(fields.map((field) => [field, null]));
  const db = {
    adAccount: table(
      {
        ...nothing('customerId', 'accessTokenEncrypted'),
        id: '',
        organizationId: 'org',
        externalId: '',
        name: 'Ads',
        currency: 'INR',
        timezoneName: 'Asia/Kolkata',
        status: 1,
        tokenSource: 'per_account',
        refreshNeeded: false,
        isAgencyAccount: false,
      },
      ['externalId']
    ),
    adEntity: table(
      {
        ...nothing('parentId', 'objective', 'dailyBudget', 'learningStatus', 'learningSince'),
        ...nothing('details', 'readAt', 'updatedAt'),
        adAccountId: '',
        level: '',
        externalId: '',
        name: '',
        status: '',
      },
      ['adAccountId', 'externalId'],
      'updatedAt'
    ),
    adInsightDaily: table(
      {
        ...nothing('frequency', 'ctr', 'cpc', 'linkClicks', 'outboundClicks', 'landingPageViews'),
        ...nothing('conversations', 'thruPlays', 'video25', 'video50', 'video75', 'video100'),
        ...nothing('fetchedAt', 'date'),
        adAccountId: '',
        level: '',
        entityId: '',
        spend: 0,
        impressions: 0,
        reach: 0,
        clicks: 0,
        leads: 0,
        purchases: 0,
        purchaseValue: 0,
        addToCart: 0,
      },
      ['level', 'entityId', 'date'],
      'fetchedAt'
    ),
    socialSavedAnswer: table(
      {
        ...nothing('payload', 'readAt', 'attemptAt', 'lockedUntil', 'blockedUntil', 'lastError'),
        ...nothing('openedAt'),
        createdAt: null,
        organizationId: '',
        provider: '',
        accountId: '',
        kind: '',
        key: '',
      },
      ['provider', 'accountId', 'kind', 'key']
    ),
    socialSyncState: table(
      {
        ...nothing('adAccountId', 'lastRunAt', 'lastSuccessAt', 'backfillDoneAt'),
        organizationId: '',
        kind: '',
      },
      ['adAccountId', 'kind']
    ),
    socialLead: table(
      {
        ...nothing('customerId', 'name', 'email', 'phone', 'formId', 'createdAt'),
        organizationId: 'org',
        source: 'facebook',
        externalId: '',
        payload: {},
      },
      ['organizationId', 'source', 'externalId']
    ),
    socialIntegration: table(
      {
        ...nothing('customerId', 'deletedAt'),
        organizationId: 'org',
        providerIdentifier: 'facebook',
        internalId: '',
        name: '',
        accessToken: '',
        disabled: false,
        inBetweenSteps: false,
      },
      ['internalId']
    ),
    organization: { findUnique: async () => ({ timeZone: 'Asia/Kolkata' }) },
    $transaction: async (work: Promise<unknown>[]) => Promise.all(work),
  };
  return db;
}

export type FakeAdsDb = ReturnType<typeof fakeAdsDb>;

/** Empties every table. */
export function clearDb(db: FakeAdsDb): void {
  for (const one of Object.values(db)) if ('rows' in one) one.rows.length = 0;
}
