import {
  Activity,
  CircleUserRound,
  KeyRound,
  ListChecks,
  Users,
  PackageOpen,
  Workflow,
  type LucideIcon,
} from 'lucide-react';

/** One inventory for the Settings landing page and its sidebar sub-navigation. */
export type SettingsPage = {
  href: string;
  icon: LucideIcon;
  title: string;
  text: string;
  editorOnly: boolean;
  /** Only administrators; everyone else sees it locked. */
  adminOnly?: boolean;
  /** Any signed-in account, viewers included; the public sees it locked. */
  memberOnly?: boolean;
};

/**
 * In the order people reach for them: what is readable by everyone first, then
 * monitoring, then the content that is configured, then administration, and
 * last what is about the signed-in account itself.
 */
export const SETTINGS_PAGES: SettingsPage[] = [
  {
    href: '/settings/lineage',
    icon: Workflow,
    title: 'Lineage',
    text: 'What every chart is made from, and what would change with it: tables, fragments, queries, charts and dashboards, and how they read each other.',
    editorOnly: false,
  },
  {
    href: '/settings/runs',
    icon: Activity,
    title: 'Query health',
    text: 'What is running now, how long each query takes to run, stale results and the dashboards they affect.',
    editorOnly: true,
  },
  {
    href: '/settings/lists',
    icon: ListChecks,
    title: 'Lists',
    text: 'Values queries read as {{list:name}}, kept per data source or for all of them. Changing one reruns the queries that read it.',
    editorOnly: true,
  },
  {
    href: '/settings/bundles',
    icon: PackageOpen,
    title: 'Bundles',
    text: 'Import a dashboard, its charts and its queries from a bundle file or URL. Export any dashboard as one from its Share menu.',
    editorOnly: true,
  },
  {
    href: '/settings/users',
    icon: Users,
    title: 'Users',
    text: 'Who may sign in and with which role: viewers read, editors edit, admins manage accounts. Add people by email and hand them a link to choose a password.',
    editorOnly: true,
    adminOnly: true,
  },
  {
    href: '/settings/account',
    icon: CircleUserRound,
    title: 'Account',
    text: 'Your email and role, and where you change your password.',
    editorOnly: false,
    memberOnly: true,
  },
  {
    href: '/settings/tokens',
    icon: KeyRound,
    title: 'API tokens',
    text: 'Read-only tokens for scripts and other tools. A token reads what your account reads, and can change nothing.',
    editorOnly: false,
    memberOnly: true,
  },
];
