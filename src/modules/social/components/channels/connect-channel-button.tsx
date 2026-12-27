'use client';

import { apiFetch, ApiError } from '@/shared/lib/fetcher';

/** Starts a connection from the client portal. Pass `refreshId` to reconnect that channel. */
export function ConnectChannelButton({
  provider,
  refreshId,
  label,
  className,
}: {
  provider: string;
  refreshId?: string;
  label: string;
  className?: string;
}) {
  async function connect() {
    const params = new URLSearchParams({
      portal: '1',
      ...(refreshId ? { refresh: refreshId } : {}),
    });
    try {
      const { url } = await apiFetch<{ url: string }>(
        `/api/social/integrations/connect/${provider}?${params}`
      );
      window.location.href = url;
    } catch (error) {
      window.alert(error instanceof ApiError ? error.message : 'Could not start the connection');
    }
  }

  return (
    <button type="button" onClick={() => void connect()} className={className}>
      {label}
    </button>
  );
}
