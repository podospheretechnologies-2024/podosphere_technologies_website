/** Puts one parameter in the address without a page load (null takes it out), so the menu follows. */
export function replaceQueryParam(name: string, value: string | null): void {
  const params = new URLSearchParams(window.location.search);
  if (params.get(name) === value) return;
  if (value === null) params.delete(name);
  else params.set(name, value);
  const query = params.toString();
  window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
}
