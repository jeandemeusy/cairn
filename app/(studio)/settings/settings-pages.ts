import {
  Activity,
  ListChecks,
  Users,
  PackageOpen,
  Workflow,
  type LucideIcon,
} from 'lucide-react';

/** The pages under Manage in the sidebar. */
export type SettingsPage = {
  href: string;
  icon: LucideIcon;
  title: string;
  editorOnly: boolean;
  /** Only administrators. */
  adminOnly?: boolean;
};

/** In the order people reach for them. */
export const SETTINGS_PAGES: SettingsPage[] = [
  {
    href: '/settings/runs',
    icon: Activity,
    title: 'Query health',
    editorOnly: true,
  },
  {
    href: '/settings/lineage',
    icon: Workflow,
    title: 'Lineage',
    editorOnly: false,
  },
  {
    href: '/settings/lists',
    icon: ListChecks,
    title: 'Lists',
    editorOnly: true,
  },
  {
    href: '/settings/bundles',
    icon: PackageOpen,
    title: 'Bundles',
    editorOnly: true,
  },
  {
    href: '/settings/users',
    icon: Users,
    title: 'Users',
    editorOnly: true,
    adminOnly: true,
  },
];

/** The pages someone may open: another role's are left out, not shown locked. */
export const settingsPagesFor = (
  role: 'viewer' | 'editor' | 'admin' | undefined,
): SettingsPage[] =>
  SETTINGS_PAGES.filter((page) =>
    page.adminOnly
      ? role === 'admin'
      : !page.editorOnly || role === 'editor' || role === 'admin',
  );
