import type { Metadata } from 'next';
import { SettingsPanel } from '@/modules/social/components/settings/settings-panel';

export const metadata: Metadata = {
  title: 'Settings',
};

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { tab } = await searchParams;
  return <SettingsPanel initialTab={tab} />;
}
