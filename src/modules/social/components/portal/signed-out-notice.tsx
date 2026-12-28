'use client';

import { useEffect, useState } from 'react';
import { SIGNED_OUT_EVENT } from '@/shared/lib/fetcher';
import { portalLoginHref } from '../../lib/portal-path';

export function SignedOutNoticeView({ message, href }: { message: string; href: string }) {
  return (
    <div className="theme-social theme-social-light fixed inset-x-0 top-0 z-50 shadow-lg">
      <div
        role="alert"
        className="border-warning bg-surface flex flex-wrap items-center justify-between gap-3 border-b-2 px-4 py-3 text-sm md:px-6"
      >
        <p className="font-medium">{message}</p>
        {/* A full page load, so nothing of this login stays in memory. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a
          href={href}
          className="bg-foreground text-background inline-flex min-h-11 items-center rounded-lg px-4 font-medium"
        >
          Sign in
        </a>
      </div>
    </div>
  );
}

/** The login ended while a page was open: what is on screen stays, but nothing can be saved. */
export function SignedOutNotice() {
  const [notice, setNotice] = useState<{ message: string; href: string } | null>(null);

  useEffect(() => {
    const show = (event: Event) =>
      setNotice({
        message: (event as CustomEvent<string>).detail,
        href: portalLoginHref(window.location.pathname + window.location.search),
      });
    window.addEventListener(SIGNED_OUT_EVENT, show);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, show);
  }, []);

  return notice && <SignedOutNoticeView {...notice} />;
}
