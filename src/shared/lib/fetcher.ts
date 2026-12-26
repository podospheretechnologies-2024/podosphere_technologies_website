export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    /** The whole error body, for callers that need more than the message. */
    public readonly body: unknown = null
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(response.status, body?.error ?? `Request failed (${response.status})`, body);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export function fetcher<T>(url: string): Promise<T> {
  return apiFetch<T>(url);
}
