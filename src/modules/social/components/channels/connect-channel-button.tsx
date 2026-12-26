'use client';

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
    const response = await fetch(`/api/social/integrations/connect/${provider}?${params}`);
    const payload = (await response.json()) as { url?: string; error?: string };
    if (payload.url) {
      window.location.href = payload.url;
      return;
    }
    window.alert(payload.error || 'Could not start the connection');
  }

  return (
    <button type="button" onClick={() => void connect()} className={className}>
      {label}
    </button>
  );
}
