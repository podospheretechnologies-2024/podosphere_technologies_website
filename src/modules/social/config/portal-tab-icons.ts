import type { LucideIcon } from 'lucide-react';
import {
  Bot,
  Briefcase,
  CalendarDays,
  ChartColumn,
  Contact,
  FileText,
  Image as ImageIcon,
  Inbox,
  LayoutDashboard,
  Megaphone,
  MessageCircle,
  MessagesSquare,
  Plug,
  Puzzle,
  TrendingUp,
} from 'lucide-react';
import type { PortalTabId } from './portal-tabs';

export const portalTabIcons: Record<PortalTabId, LucideIcon> = {
  overview: LayoutDashboard,
  content: CalendarDays,
  agent: Bot,
  analytics: ChartColumn,
  brand: ImageIcon,
  plugs: Plug,
  channels: Puzzle,
  whatsapp: MessageCircle,
  sales: TrendingUp,
  requests: Briefcase,
  chat: MessagesSquare,
  ads: Megaphone,
  inbox: Inbox,
  leads: Contact,
  reports: FileText,
};
