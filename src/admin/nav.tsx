import type { ReactNode } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Boxes,
  FileText,
  Landmark,
  LayoutDashboard,
  LifeBuoy,
  Mail,
  Megaphone,
  Package,
  RotateCcw,
  ScrollText,
  Shield,
  ShoppingBag,
  Store,
  Users,
} from 'lucide-react';
import type { Permission } from './lib/access';

export interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  any: readonly Permission[];
  end?: boolean;
  badge?: 'orders' | 'returns';
}

export interface NavGroup {
  label: string | null;
  items: NavItem[];
}

/** Every entry here is a real route in AdminApp; items the role cannot use are not rendered. */
export const NAV: NavGroup[] = [
  {
    label: null,
    items: [
      {
        to: '/admin',
        label: 'Dashboard',
        icon: <LayoutDashboard size={18} />,
        any: ['dashboard.view'],
        end: true,
      },
      {
        to: '/admin/analytics',
        label: 'Analytics',
        icon: <BarChart3 size={18} />,
        any: ['analytics.view'],
      },
      {
        to: '/admin/finance',
        label: 'Finance',
        icon: <Landmark size={18} />,
        any: ['finance.view'],
      },
      {
        to: '/admin/reports',
        label: 'Reports',
        icon: <FileText size={18} />,
        any: ['reports.export'],
      },
    ],
  },
  {
    label: 'Commerce',
    items: [
      {
        to: '/admin/orders',
        label: 'Orders',
        icon: <ShoppingBag size={18} />,
        any: ['orders.view'],
        badge: 'orders',
      },
      {
        to: '/admin/returns',
        label: 'Returns & refunds',
        icon: <RotateCcw size={18} />,
        any: ['returns.view', 'orders.refund'],
        badge: 'returns',
      },
      {
        to: '/admin/products',
        label: 'Products',
        icon: <Package size={18} />,
        any: ['products.view'],
      },
      {
        to: '/admin/inventory',
        label: 'Inventory',
        icon: <Boxes size={18} />,
        any: ['inventory.view'],
      },
      {
        to: '/admin/customers',
        label: 'Customers',
        icon: <Users size={18} />,
        any: ['customers.view'],
      },
    ],
  },
  {
    label: 'Marketing',
    items: [
      {
        to: '/admin/promotions',
        label: 'Promotions',
        icon: <Megaphone size={18} />,
        any: ['marketing.view'],
      },
      {
        to: '/admin/newsletter',
        label: 'Newsletter',
        icon: <Mail size={18} />,
        any: ['marketing.view'],
      },
      {
        to: '/admin/content',
        label: 'Storefront content',
        icon: <Store size={18} />,
        any: ['content.write', 'content.publish'],
      },
    ],
  },
  {
    label: 'Operations',
    items: [
      {
        to: '/admin/support',
        label: 'Support',
        icon: <LifeBuoy size={18} />,
        any: ['support.view'],
      },
      { to: '/admin/notifications', label: 'Notifications', icon: <Bell size={18} />, any: [] },
    ],
  },
  {
    label: 'Administration',
    items: [
      {
        to: '/admin/team',
        label: 'Team & roles',
        icon: <Shield size={18} />,
        any: ['team.manage'],
      },
      {
        to: '/admin/audit',
        label: 'Audit log',
        icon: <ScrollText size={18} />,
        any: ['audit.view'],
      },
      {
        to: '/admin/system',
        label: 'System health',
        icon: <Activity size={18} />,
        any: ['system.view'],
      },
    ],
  },
];
