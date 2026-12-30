import 'server-only';

/**
 * Keeps answers for a short time, so the pictures of one preview do not each ask for the same thing.
 * A failure is not kept. The oldest answer goes when there are more than `size`.
 */
export function remember<T>(options: { size: number; ms: number }) {
  const kept = new Map<string, { until: number; value: Promise<T> }>();
  return (key: string, load: () => Promise<T>): Promise<T> => {
    const known = kept.get(key);
    if (known && known.until > Date.now()) return known.value;
    const value = load();
    kept.delete(key);
    kept.set(key, { until: Date.now() + options.ms, value });
    value.catch(() => {
      if (kept.get(key)?.value === value) kept.delete(key);
    });
    if (kept.size > options.size) kept.delete(kept.keys().next().value!);
    return value;
  };
}
