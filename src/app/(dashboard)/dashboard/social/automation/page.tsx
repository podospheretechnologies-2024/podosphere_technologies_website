import type { Metadata } from 'next';
import { AutomationPanel } from '@/modules/social/components/automation/automation-panel';

export const metadata: Metadata = {
  title: 'Auto-posting',
};

export default function AutomationPage() {
  return <AutomationPanel />;
}
