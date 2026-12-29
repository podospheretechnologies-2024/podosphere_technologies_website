import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const address = vi.hoisted(() => ({ query: '' }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(address.query),
  useRouter: () => ({}),
}));

import { LoginTabs } from './login-tabs';

function open(query: string) {
  address.query = query;
  return renderToStaticMarkup(createElement(LoginTabs));
}

describe('login page', () => {
  it('tells a client whose portal has no open page why they are back here', () => {
    const page = open('error=portal-off');
    expect(page).toContain('has not opened any page of the portal');
    expect(page).toContain('Log in to portal');
  });

  it('starts on the client login for a link into the portal, and only for that', () => {
    expect(open('next=%2Fportal%2Fchat')).toContain('Log in to portal');
    // The button of a reminder.
    expect(open('next=%2Fportal%2Fcontent%3Fshow%3Dwaiting')).toContain('Log in to portal');
    expect(open('next=%2Fdashboard%2Fsocial')).not.toContain('Log in to portal');
    expect(open('next=%2F%2Fevil.test%2Fportal')).not.toContain('Log in to portal');
  });

  it('starts on the team login without a message', () => {
    const page = open('');
    expect(page).not.toContain('role="alert"');
    expect(page).toContain('Log in to your Podo Social workspace');
    expect(open('error=sso')).toContain('That sign-in link has expired');
  });
});
