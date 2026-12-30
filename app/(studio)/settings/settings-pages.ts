import {
  Activity,
  KeyRound,
  ListChecks,
  Users,
  PackageOpen,
  Plug,
  Workflow,
  type LucideIcon,
} from 'lucide-react';

/** What the pages are for, in the order they are shown. */
const GROUPS = ['Monitor', 'Content', 'Connect', 'Accounts'] as const;

export type SettingsGroup = (typeof GROUPS)[number];

/** One inventory for the Settings landing page and its sidebar sub-navigation. */
export type SettingsPage = {
  href: string;
  group: SettingsGroup;
  icon: LucideIcon;
  title: string;
  text: string;
  editorOnly: boolean;
  /** Only administrators; everyone else sees it locked. */
  adminOnly?: boolean;
  /** Any signed-in account, viewers included; the public sees it locked. */
  memberOnly?: boolean;
};

/** Group by group, each in the order people reach for them. */
export const SETTINGS_PAGES: SettingsPage[] = [
  {
    href: '/settings/runs',
    group: 'Monitor',
    icon: Activity,
    title: 'Query health',
    text: 'What is running now, how long each query takes to run, stale results and the dashboards they affect.',
    editorOnly: true,
  },
  {
    href: '/settings/lineage',
    group: 'Monitor',
    icon: Workflow,
    title: 'Lineage',
    text: 'What every chart is made from, and what would change with it: tables, fragments, queries, charts and dashboards, and how they read each other.',
    editorOnly: false,
  },
  {
    href: '/settings/lists',
    group: 'Content',
    icon: ListChecks,
    title: 'Lists',
    text: 'Values queries read as {{list:name}}, kept per data source or for all of them. Changing one reruns the queries that read it.',
    editorOnly: true,
  },
  {
    href: '/settings/bundles',
    group: 'Content',
    icon: PackageOpen,
    title: 'Bundles',
    text: 'Import a dashboard, its charts and its queries from a bundle file or URL. Export any dashboard as one from its Share menu.',
    editorOnly: true,
  },
  {
    href: '/settings/connect',
    group: 'Connect',
    icon: Plug,
    title: 'MCP and API',
    text: 'Read this Cairn from an assistant over MCP or from a script, with commands to copy.',
    editorOnly: false,
  },
  {
    href: '/settings/tokens',
    group: 'Connect',
    icon: KeyRound,
    title: 'API tokens',
    text: 'Read-only tokens for scripts and other tools. A token reads what your account reads, and can change nothing.',
    editorOnly: false,
    memberOnly: true,
  },
  {
    href: '/settings/users',
    group: 'Accounts',
    icon: Users,
    title: 'Users',
    text: 'Who may sign in and with which role: viewers read, editors edit, admins manage accounts. Add people by email and hand them a link to choose a password.',
    editorOnly: true,
    adminOnly: true,
  },
];

/** The pages by group. */
export const SETTINGS_GROUPS = GROUPS.map((name) => ({
  name,
  pages: SETTINGS_PAGES.filter((page) => page.group === name),
}));
