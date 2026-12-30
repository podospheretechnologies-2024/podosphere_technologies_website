import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * "Team members see only their own chats and leads" is only as good as its weakest way in. A file
 * that reads or changes these tables uses own-scope.ts, or says here why it does not have to.
 */
const TABLES = [
  'socialInboxThread',
  'socialInboxMessage',
  'socialInboxNote',
  'socialInboxThreadLabel',
  'socialInboxAutoLog',
  'socialLead',
  'whatsAppConversation',
  'whatsAppMessage',
  'whatsAppCall',
];
const TOUCHES = new RegExp(
  `\\.(${TABLES.join('|')})\\s*\\.(find|count|groupBy|aggregate|update|delete|upsert)`
);
const CHECKS = /\b(ownedWhere|ownWhere|mayOpenOwn|leadWhere)\(/;

const NO_PERSON = 'runs for a webhook, a worker or the website, not for a signed-in person';
const CLIENT_VIEW = "the client's own login, which always sees everything of that client";
const NUMBERS = 'numbers of the whole client, no names and no text';

const UNFILTERED: Record<string, string> = {
  'alerts/alert.service.ts': `${NO_PERSON}; chat-alert.ts picks who hears of a late chat`,
  'assign/assign-engine.ts': NO_PERSON,
  'assign/assign-release.ts': 'gives back what someone who left the client had',
  'assign/assign-share-out.ts': 'the settings screen, for owners and admins',
  'assign/assign-subject.ts': NO_PERSON,
  'customers/channel-mapping.ts': 'moves a channel to another client, for owners and admins',
  'growth/period-report.service.ts': NUMBERS,
  'inbox/inbox-auto.repository.ts': 'the log list gets its limit from inbox-auto-admin.service.ts',
  'inbox/inbox-auto.service.ts': NO_PERSON,
  'inbox/store-inbound.ts': NO_PERSON,
  'leads/lead-ingest.ts': NO_PERSON,
  'meta-events/meta-event.handlers.ts': NO_PERSON,
  'ops-portal/lead-event.ts': NO_PERSON,
  'ops-portal/portal-chat.service.ts': 'the operations portal, by its own key',
  'overview/overview.service.ts': NUMBERS,
  'podocrm/podocrm-lead-sync.service.ts': NO_PERSON,
  'portal/portal-inbox.service.ts': CLIENT_VIEW,
  'portal/portal-leads.service.ts': CLIENT_VIEW,
  'portal/portal-overview.service.ts': CLIENT_VIEW,
  'portal/portal-whatsapp.service.ts': CLIENT_VIEW,
  'reports/report.service.ts': NUMBERS,
  'shopify/shopify-webhook.service.ts': NO_PERSON,
  'website-chat/website-admin.service.ts': 'deletes a visitor chat, for owners and admins',
  'website-chat/website-cleanup.ts': NO_PERSON,
  'website-chat/website-public.service.ts': NO_PERSON,
  'whatsapp/agency-whatsapp.service.ts': `chats per ad: ${NUMBERS}`,
  'whatsapp/cod-reply.service.ts': NO_PERSON,
  'whatsapp/whatsapp-call-settings.service.ts': 'admins only, and only how long files stay',
  'whatsapp/whatsapp-call.fetch.ts': NO_PERSON,
  'whatsapp/whatsapp-call.files.ts':
    'one call that whatsapp-call.service.ts has checked, or the clean-up job',
  'whatsapp/whatsapp-call.jobs.ts': NO_PERSON,
  'whatsapp/whatsapp-call.missed.ts': NO_PERSON,
  'whatsapp/whatsapp-call.state.ts':
    'one call that whatsapp-call.service.ts has checked, or for Meta and the worker',
  'whatsapp/whatsapp-call.webhook.ts': NO_PERSON,
  'whatsapp/whatsapp-growth.service.ts': 'who opted out and how many went out today, before a send',
  'whatsapp/whatsapp-webhook.service.ts': NO_PERSON,
};

const SRC = path.resolve(__dirname, '../..');
const SERVER = path.join('modules', 'social', 'server');

/** Files in these tables, by their path in the social server folder, else in `src`. */
const touching = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter(
    (file) =>
      /\.tsx?$/.test(file) && !/\.(test|spec)\.tsx?$/.test(file) && !file.startsWith('generated')
  )
  .flatMap((file) => {
    const code = readFileSync(path.join(SRC, file), 'utf8');
    if (!TOUCHES.test(code)) return [];
    const name = file.startsWith(SERVER) ? path.relative(SERVER, file) : file;
    return [{ name: name.split(path.sep).join('/'), checks: CHECKS.test(code) }];
  });

describe('own chats and leads only', () => {
  it('sees the files that hold chats and leads', () => {
    expect(touching.length).toBeGreaterThan(20);
    expect(touching.map(({ name }) => name)).toContain('inbox/inbox.service.ts');
  });

  it('every file that reads them checks who may see them, or says why not', () => {
    const forgotten = touching.filter(({ name, checks }) => !checks && !(name in UNFILTERED));
    expect(forgotten.map(({ name }) => name)).toEqual([]);
  });

  it('the list of exceptions has no old lines', () => {
    const unchecked = new Set(touching.filter(({ checks }) => !checks).map(({ name }) => name));
    expect(Object.keys(UNFILTERED).filter((name) => !unchecked.has(name))).toEqual([]);
  });

  // One call with ownedWhere must not excuse a second one in the same file that only has scopeWhere.
  it('a file that uses own-scope never falls back to the plain client scope for them', () => {
    const slips = touching
      .filter(({ checks }) => checks)
      .flatMap(({ name }) => {
        const file = path.join(SRC, SERVER, name);
        const code = readFileSync(file, 'utf8');
        const calls = code.split(new RegExp(`\\.(?:${TABLES.join('|')})\\s*\\.`)).slice(1);
        return calls
          .filter((call) => /\bscopeWhere\(/.test(call.slice(0, call.indexOf(';'))))
          .map((call) => `${name}: ${call.slice(0, 60)}`);
      });
    expect(slips).toEqual([]);
  });

  // The client's own login shows every chat and lead, so nobody with the limit may make one.
  it.each([
    'magic-link',
    'portal-login',
    'approvers',
    'approvers/[approverId]',
    'approvers/[approverId]/password',
  ])('clients/[id]/%s asks for the right to a portal login', (route) => {
    const file = path.join(SRC, 'app/api/social/clients/[id]', route, 'route.ts');
    expect(readFileSync(file, 'utf8')).toContain('await requirePortalLoginRight(');
  });
});
