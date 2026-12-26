/** Puts one parameter in the address without a page load, so the menu follows an in-page tab. */
export function replaceQueryParam(name: string, value: string): void {
  const params = new URLSearchParams(window.location.search);
  if (params.get(name) === value) return;
  params.set(name, value);
  window.history.replaceState(null, '', `${window.location.pathname}?${params}`);
}
