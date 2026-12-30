'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Database,
  Folder,
  House,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  X,
  type LucideIcon,
} from 'lucide-react';

import { Logo } from '../logo';
import { StyleSwitch, ThemeSwitch } from '../style';
import { api } from './api';
import { updatesText, useBundleUpdateCount } from './bundle-updates';
import { useFailingBadge } from './failing';
import { SearchButton } from './search';
import { setFolded, useFolded, useNav } from './nav';
import { initialsOf } from './initials';
import { useSession } from './session';
import { LockedLink } from './locked-link';
import { SETTINGS_GROUPS } from './settings/settings-pages';
import { VersionLine } from './version-line';
import type { AppVersion } from '@/lib/version';

/**
 * The studio's navigation: home, every dashboard (with the sections of the
 * one on screen), queries and settings, plus the style switch and the
 * editing lock. Folds to icons on wide screens; a drawer on narrow ones.
 */

type DashboardLink = {
  slug: string;
  title: string;
  folderId: string | null;
};
type DashboardFolder = { id: string; name: string };

function NavLink({
  href,
  icon: Icon,
  label,
  active,
  className,
  onNavigate,
  locked = false,
  failing,
  updates = 0,
}: {
  href: string;
  icon?: LucideIcon;
  label: string;
  active: boolean;
  className?: string;
  onNavigate: () => void;
  locked?: boolean;
  /** What keeps failing, shown as a count on the link. */
  failing?: { count: number; text: string };
  /** How many bundles have a newer file, shown as a tag on the link. */
  updates?: number;
}) {
  const problem = failing && failing.count > 0 ? failing : null;
  return (
    <LockedLink
      href={href}
      className={`nav-link ${className ?? ''}`}
      title={
        [label, problem?.text, updates > 0 && updatesText(updates)]
          .filter(Boolean)
          .join('. ')
      }
      onClick={onNavigate}
      locked={locked}
      active={active}
    >
      {Icon && <Icon size={16} aria-hidden="true" />}
      <span>{label}</span>
      {problem && (
        <>
          <b className="nav-failing" aria-hidden="true">
            {problem.count}
          </b>
          <span className="sr-only">{problem.text}</span>
        </>
      )}
      {updates > 0 && (
        <b className="nav-update">
          {updates === 1 ? 'Update' : `${updates} updates`}
        </b>
      )}
    </LockedLink>
  );
}

/** The section of the dashboard currently in view, for the highlight. */
function useActiveSection(ids: string[]): string | null {
  const [active, setActive] = useState<string | null>(null);
  const key = ids.join('|');
  useEffect(() => {
    if (!key) return;
    const targets = key
      .split('|')
      .map((id) => document.getElementById(id))
      .filter((node): node is HTMLElement => node !== null);
    if (!targets.length) return;
    const visible = new Map<string, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting)
            visible.set(entry.target.id, entry.boundingClientRect.top);
          else visible.delete(entry.target.id);
        }
        // The topmost heading on screen; past the last one, keep the last.
        const first = [...visible.entries()].sort((a, b) => a[1] - b[1])[0];
        if (first) setActive(first[0]);
      },
      { rootMargin: '0px 0px -55% 0px' },
    );
    for (const target of targets) observer.observe(target);
    return () => observer.disconnect();
  }, [key]);
  return active;
}

export function Sidebar({ version }: { version: AppVersion | null }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, member, signOut } = useSession();
  const { dashboard, dashboardsRevision } = useNav();
  const folded = useFolded();
  const failing = useFailingBadge(Boolean(user));
  const updates = useBundleUpdateCount(Boolean(user));
  const [open, setOpen] = useState(false);
  // Set when the drawer is dismissed with Escape or its close button, which is
  // when focus goes back to the menu button; following a link leaves it where
  // the navigation puts it.
  const restoreFocus = useRef(false);
  const [dashboards, setDashboards] = useState<DashboardLink[] | null>(null);
  const [folders, setFolders] = useState<DashboardFolder[]>([]);
  const activeSection = useActiveSection(
    dashboard?.sections.map((section) => section.id) ?? [],
  );

  useEffect(() => {
    let live = true;
    api<{ dashboards: DashboardLink[] }>('/api/v1/dashboards')
      .then(({ dashboards: list }) => live && setDashboards(list))
      .catch(() => live && setDashboards([]));
    api<{ folders: DashboardFolder[] }>('/api/v1/dashboard-folders')
      .then(({ folders: list }) => live && setFolders(list))
      .catch(() => live && setFolders([]));
    return () => {
      live = false;
    };
  }, [user, dashboardsRevision]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      restoreFocus.current = true;
      setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // An open drawer is modal: the page and the bar behind it cannot be reached,
  // focus moves into it, and it comes back to the menu button when it is
  // dismissed (not when a link closed it: focus belongs to the new page then).
  // Widening the window turns the drawer back into a sidebar, so the page
  // behind it must not stay unreachable.
  useEffect(() => {
    if (!open) return;
    const behind = document.querySelectorAll('.studio-main, .mobile-bar');
    const release = () => {
      for (const node of behind) node.removeAttribute('inert');
    };
    for (const node of behind) node.setAttribute('inert', '');
    document.querySelector<HTMLElement>('.sidebar-close')?.focus();
    const narrow = window.matchMedia('(width <= 900px)');
    const onWiden = () => {
      if (narrow.matches) return;
      release();
      setOpen(false);
    };
    narrow.addEventListener('change', onWiden);
    return () => {
      narrow.removeEventListener('change', onWiden);
      release();
      if (restoreFocus.current)
        document.querySelector<HTMLElement>('.mobile-menu')?.focus();
      restoreFocus.current = false;
    };
  }, [open]);

  const close = () => setOpen(false);
  const dismiss = () => {
    restoreFocus.current = true;
    setOpen(false);
  };
  const within = (prefix: string) =>
    pathname === prefix || pathname.startsWith(`${prefix}/`);
  const currentDashboard = pathname.startsWith('/dashboards/')
    ? decodeURIComponent(pathname.split('/')[2] ?? '')
    : null;

  const dashboardLink = (entry: DashboardLink) => {
    const here = currentDashboard === entry.slug;
    const sections =
      here && dashboard?.slug === entry.slug ? dashboard.sections : [];
    return (
      <li key={entry.slug}>
        <NavLink
          href={`/dashboards/${entry.slug}`}
          label={entry.title}
          active={here}
          onNavigate={close}
        />
        {sections.length > 0 && (
          <ul className="nav-sections" aria-label={`${entry.title} sections`}>
            {sections.map((section) => (
              <li key={section.id}>
                <a
                  href={`#${section.id}`}
                  className="nav-section"
                  aria-current={
                    activeSection === section.id ? 'location' : undefined
                  }
                  onClick={close}
                >
                  {section.title}
                </a>
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <>
      <header className="mobile-bar">
        <button
          type="button"
          className="mobile-menu"
          aria-label="Open navigation"
          aria-expanded={open}
          aria-controls="studio-sidebar"
          onClick={() => setOpen(true)}
        >
          <Menu size={18} aria-hidden="true" />
        </button>
        <Link className="sidebar-brand" href="/">
          <Logo />
          <span>cairn</span>
        </Link>
      </header>

      <aside
        id="studio-sidebar"
        className={`sidebar ${folded ? 'folded' : ''} ${open ? 'open' : ''}`}
        aria-label="Navigation"
      >
        <div className="sidebar-head">
          <Link className="sidebar-brand" href="/" onClick={close} title="Home">
            <Logo />
            <span>cairn</span>
          </Link>
          <button
            type="button"
            className="sidebar-icon sidebar-close"
            aria-label="Close navigation"
            onClick={dismiss}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <SearchButton onOpen={close} />

        <nav className="sidebar-nav" aria-label="Main">
          <ul>
            <li>
              <NavLink
                href="/"
                icon={House}
                label="Home"
                active={pathname === '/'}
                onNavigate={close}
              />
            </li>
            <li className="nav-group">
              <NavLink
                href="/dashboards"
                icon={LayoutDashboard}
                label="Dashboards"
                active={pathname === '/dashboards'}
                onNavigate={close}
              />
              {within('/dashboards') && (
                <ul className="nav-children">
                  {folders.map((folder) => {
                    const entries =
                      dashboards?.filter(
                        (entry) => entry.folderId === folder.id,
                      ) ?? [];
                    const active = entries.some(
                      (entry) => entry.slug === currentDashboard,
                    );
                    return (
                      <li key={`${folder.id}-${active}`}>
                        <details
                          className="nav-folder"
                          open={active || undefined}
                        >
                          <summary title={folder.name}>
                            <Folder size={15} aria-hidden="true" />
                            <span>{folder.name}</span>
                          </summary>
                          <ul>
                            {entries.map(dashboardLink)}
                            {entries.length === 0 && (
                              <li className="nav-empty">Empty folder</li>
                            )}
                          </ul>
                        </details>
                      </li>
                    );
                  })}
                  {dashboards
                    ?.filter((entry) => !entry.folderId)
                    .map(dashboardLink)}
                  {dashboards?.length === 0 && (
                    <li className="nav-empty">None yet</li>
                  )}
                </ul>
              )}
            </li>
            <li>
              <NavLink
                href="/queries"
                icon={Database}
                label="Queries"
                active={within('/queries')}
                onNavigate={close}
              />
            </li>
            <li className="nav-group">
              <NavLink
                href="/settings"
                icon={Settings}
                label="Settings"
                active={pathname === '/settings'}
                onNavigate={close}
                failing={within('/settings') && !folded ? undefined : failing}
              />
              {within('/settings') && (
                <ul className="nav-children">
                  {SETTINGS_GROUPS.map((group) => (
                    <li key={group.name}>
                      <span
                        className="nav-group-name"
                        id={`settings-${group.name}`}
                      >
                        {group.name}
                      </span>
                      <ul aria-labelledby={`settings-${group.name}`}>
                        {group.pages.map((page) => (
                          <li key={page.href}>
                            <NavLink
                              href={page.href}
                              icon={page.icon}
                              label={page.title}
                              active={within(page.href)}
                              onNavigate={close}
                              failing={page.href === '/settings/runs' ? failing : undefined}
                              updates={page.href === '/settings/bundles' ? updates : 0}
                              locked={
                                page.adminOnly
                                  ? member?.role !== 'admin'
                                  : page.memberOnly
                                    ? !member
                                    : page.editorOnly && user === null
                              }
                            />
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              )}
            </li>
            <li>
              <NavLink
                href="/guide"
                icon={BookOpen}
                label="Guide"
                active={within('/guide')}
                onNavigate={close}
              />
            </li>
          </ul>
        </nav>

        <div className="sidebar-foot">
          <div className="appearance">
            <StyleSwitch />
            <ThemeSwitch />
          </div>
          {member === undefined ? null : member ? (
            <>
              <div
                className="sidebar-who"
                title={`Signed in as ${member.email ?? member.username} (${member.role})`}
              >
                <span className="sidebar-who-avatar" aria-hidden="true">
                  {initialsOf(member.email ?? member.username)}
                </span>
                <span className="sidebar-who-text">
                  <strong>{member.email ?? 'Super admin'}</strong>
                  <small>{member.role}</small>
                </span>
              </div>
              <button
                type="button"
                className="nav-link"
                title="Sign out"
                onClick={() => void signOut().then(() => router.refresh())}
              >
                <LogOut size={16} aria-hidden="true" />
                <span>Sign out</span>
              </button>
            </>
          ) : (
            <Link
              className="nav-link"
              title="Sign in"
              href={`/login?next=${encodeURIComponent(pathname)}`}
              onClick={close}
            >
              <LogIn size={16} aria-hidden="true" />
              <span>Sign in</span>
            </Link>
          )}
          <button
            type="button"
            className="nav-link sidebar-fold"
            aria-pressed={folded}
            title={folded ? 'Expand the sidebar' : 'Fold the sidebar'}
            onClick={() => setFolded(!folded)}
          >
            {folded ? (
              <PanelLeftOpen size={16} aria-hidden="true" />
            ) : (
              <PanelLeftClose size={16} aria-hidden="true" />
            )}
            <span>{folded ? 'Expand' : 'Fold'}</span>
          </button>
          <VersionLine initial={version} signedIn={Boolean(member)} />
        </div>
      </aside>
      {open && (
        <button
          type="button"
          className="sidebar-scrim"
          aria-label="Close navigation"
          onClick={close}
        />
      )}
    </>
  );
}

/** Says so, on every page, when the query store cannot be reached at all. */
export function StudioBanner() {
  const { unavailable } = useSession();
  return unavailable ? (
    <output className="studio-banner">{unavailable}</output>
  ) : null;
}
