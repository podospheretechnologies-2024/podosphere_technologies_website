export const GROWTH_TABS = [
  { id: 'today', label: 'Today' },
  { id: 'ask', label: 'Idea box' },
  { id: 'review', label: 'Review' },
  { id: 'performance', label: 'Performance' },
  { id: 'campaigns', label: 'Campaign plan' },
  { id: 'content', label: 'Content' },
  { id: 'creators', label: 'Creators' },
  { id: 'blogs', label: 'Blogs' },
  { id: 'products', label: 'Product posts' },
  { id: 'reviews', label: 'Customer reviews' },
  { id: 'images', label: 'Images' },
  { id: 'website', label: 'Website' },
  { id: 'ideas', label: 'Ideas' },
  { id: 'log', label: 'Change log' },
  { id: 'reports', label: 'Reports' },
  { id: 'settings', label: 'Setup' },
] as const;

export type GrowthTab = (typeof GROWTH_TABS)[number]['id'];

/** The tab named in a `?tab=` value, or null when it is missing or unknown. */
export function parseGrowthTab(value: string | null | undefined): GrowthTab | null {
  return GROWTH_TABS.find((tab) => tab.id === value)?.id ?? null;
}

export function growthTabLabel(id: GrowthTab): string {
  return GROWTH_TABS.find((tab) => tab.id === id)?.label ?? id;
}
