'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Check, Folder, FolderInput, FolderPlus, Plus } from 'lucide-react';

import { api, ApiError, type DashboardRecord } from '../api';
import { ItemCard } from '../item-card';
import { useNav } from '../nav';
import { SearchBox } from '../search-box';
import { useSession } from '../session';
import { ago } from '../time';

type Summary = Omit<DashboardRecord, 'widgets'> & {
  charts: number;
  folderId: string | null;
};
type FolderRecord = { id: string; name: string };

/**
 * Moving a dashboard to a folder: an icon that appears with the star, and a
 * short list. Nothing is drawn when there is no folder to move to.
 */
function FolderMenu({
  title,
  current,
  folders,
  disabled,
  onChoose,
}: {
  title: string;
  current: string | null;
  folders: FolderRecord[];
  disabled: boolean;
  onChoose: (folderId: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const items = () =>
    Array.from(
      anchor.current?.querySelectorAll<HTMLButtonElement>(
        '[role="menuitemradio"]',
      ) ?? [],
    );
  useEffect(() => {
    if (!open) return;
    // The menu takes focus: on the current folder, else the first choice.
    const list = items();
    (
      list.find((item) => item.getAttribute('aria-checked') === 'true') ??
      list[0]
    )?.focus();
    const away = (event: MouseEvent) => {
      if (!anchor.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  const keys = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
      return;
    }
    if (event.key === 'Tab') {
      setOpen(false);
      return;
    }
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    const target =
      event.key === 'ArrowDown'
        ? list[(at + 1) % list.length]
        : event.key === 'ArrowUp'
          ? list[(at - 1 + list.length) % list.length]
          : event.key === 'Home'
            ? list[0]
            : event.key === 'End'
              ? list.at(-1)
              : undefined;
    if (!target) return;
    event.preventDefault();
    target.focus();
  };
  const choices: Array<{ id: string | null; name: string }> = [
    { id: null, name: 'No folder' },
    ...folders,
  ];
  return (
    <div className={`folder-menu${open ? ' is-open' : ''}`} ref={anchor}>
      <button
        type="button"
        className="studio-button folder-menu-trigger"
        aria-label={`Move ${title} to a folder`}
        aria-haspopup="menu"
        aria-expanded={open}
        ref={trigger}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
        title="Move to a folder"
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        <FolderInput size={14} aria-hidden="true" />
      </button>
      {open && (
        <div
          className="folder-menu-list"
          role="menu"
          tabIndex={-1}
          aria-label={`Folders for ${title}`}
          onKeyDown={keys}
        >
          {choices.map((choice) => (
            <button
              key={choice.id ?? 'none'}
              type="button"
              role="menuitemradio"
              aria-checked={choice.id === current}
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
                if (choice.id !== current) onChoose(choice.id);
              }}
            >
              <span>{choice.name}</span>
              {choice.id === current && <Check size={13} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Every dashboard as a card, by folder, the bundled ones first. */
export function DashboardList() {
  const { user } = useSession();
  const { dashboardsChanged, dashboardsRevision } = useNav();
  const router = useRouter();
  const [dashboards, setDashboards] = useState<Summary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [creating, setCreating] = useState(false);
  const [adding, setAdding] = useState<'dashboard' | 'folder' | null>(null);
  const [folders, setFolders] = useState<FolderRecord[]>([]);
  const [folderName, setFolderName] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [working, setWorking] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    let live = true;
    api<{ dashboards: Summary[] }>('/api/v1/dashboards')
      .then(({ dashboards: list }) => live && setDashboards(list))
      .catch((failure: ApiError) => live && setError(failure.message));
    api<{ folders: FolderRecord[] }>('/api/v1/dashboard-folders')
      .then(({ folders: list }) => live && setFolders(list))
      .catch((failure: ApiError) => live && setError(failure.message));
    return () => {
      live = false;
    };
  }, [user, dashboardsRevision]);

  const changeFolder = async (path: string, method: string, body?: unknown) => {
    setWorking(true);
    setError(null);
    try {
      await api(path, { method, body });
      setFolderName('');
      setAdding(null);
      setRenaming(null);
      dashboardsChanged();
    } catch (failure) {
      setError((failure as ApiError).message);
    } finally {
      setWorking(false);
    }
  };

  const cards = (items: Summary[]) =>
    items.map((dashboard) => (
      <ItemCard
        key={dashboard.id}
        href={`/dashboards/${dashboard.slug}`}
        title={dashboard.title}
        description={dashboard.description}
        favorite={{ kind: 'dashboard', slug: dashboard.slug }}
        badges={
          dashboard.visibility !== 'public' ? (
            <span className={`badge ${dashboard.visibility}`}>
              {dashboard.visibility === 'private' ? 'Private' : 'Unlisted'}
            </span>
          ) : undefined
        }
        meta={`${dashboard.charts} chart${dashboard.charts === 1 ? '' : 's'} · updated ${ago(dashboard.updatedAt)}`}
        actions={
          user && folders.length > 0 ? (
            <FolderMenu
              title={dashboard.title}
              current={dashboard.folderId}
              folders={folders}
              disabled={working}
              onChoose={(folderId) =>
                void changeFolder(
                  `/api/v1/dashboards/${encodeURIComponent(dashboard.slug)}/folder`,
                  'PUT',
                  { folderId },
                )
              }
            />
          ) : undefined
        }
      />
    ));

  const create = async (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const { dashboard } = await api<{ dashboard: DashboardRecord }>(
        '/api/v1/dashboards',
        { method: 'POST', body: { title, slug } },
      );
      dashboardsChanged();
      router.push(`/dashboards/${dashboard.slug}?edit=1`);
    } catch (failure) {
      setError((failure as ApiError).message);
      setCreating(false);
    }
  };

  const needle = filter.trim().toLowerCase();
  const shown = (dashboards ?? []).filter(
    (dashboard) =>
      !needle ||
      `${dashboard.title} ${dashboard.description ?? ''}`
        .toLowerCase()
        .includes(needle),
  );
  const inFolder = (id: string | null) =>
    shown.filter((dashboard) => (dashboard.folderId ?? null) === id);

  return (
    <main className="studio-page">
      <header className="page-head">
        <div>
          <h1>Dashboards</h1>
          <p className="studio-muted">
            Every figure on a dashboard comes from a saved, versioned query:
            open a chart&rsquo;s title to see the query behind it.
          </p>
        </div>
        {user && (
          <div className="landing-tools">
            <button
              type="button"
              className="studio-button"
              aria-expanded={adding === 'folder'}
              onClick={() => setAdding(adding === 'folder' ? null : 'folder')}
            >
              <FolderPlus size={14} aria-hidden="true" /> New folder
            </button>
            <button
              type="button"
              className="studio-button primary"
              aria-expanded={adding === 'dashboard'}
              onClick={() =>
                setAdding(adding === 'dashboard' ? null : 'dashboard')
              }
            >
              <Plus size={14} aria-hidden="true" /> New dashboard
            </button>
          </div>
        )}
      </header>
      {error && (
        <p className="studio-error" role="alert">
          {error}
        </p>
      )}
      {user && adding === 'folder' && (
        <form
          className="studio-card list-create"
          onSubmit={(event) => {
            event.preventDefault();
            void changeFolder('/api/v1/dashboard-folders', 'POST', {
              name: folderName,
            });
          }}
        >
          <label className="list-create-wide">
            <span>Folder name</span>
            <input
              className="studio-input"
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- the form opens to be typed into
              autoFocus
              value={folderName}
              onChange={(event) => setFolderName(event.target.value)}
              required
              maxLength={200}
            />
          </label>
          <div className="list-create-actions">
            <button
              type="submit"
              className="studio-button primary"
              disabled={working}
            >
              Create
            </button>
            <button
              type="button"
              className="studio-button"
              onClick={() => setAdding(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {user && adding === 'dashboard' && (
        <form
          className="studio-card list-create dashboard-create"
          onSubmit={(event) => void create(event)}
        >
          <label>
            <span>Title</span>
            <input
              className="studio-input"
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- the form opens to be typed into
              autoFocus
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
                setSlug(
                  event.target.value
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, '-')
                    .replace(/^-+|-+$/g, ''),
                );
              }}
              required
            />
          </label>
          <label>
            <span>Address</span>
            <input
              className="studio-input mono"
              placeholder="my-dashboard"
              value={slug}
              onChange={(event) => setSlug(event.target.value)}
              required
            />
          </label>
          <div className="list-create-actions">
            <button
              type="submit"
              className="studio-button primary"
              disabled={creating}
            >
              {creating ? 'Creating…' : 'Create'}
            </button>
            <button
              type="button"
              className="studio-button"
              onClick={() => setAdding(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {dashboards === null && !error && (
        <p className="studio-muted">Loading…</p>
      )}
      {dashboards && dashboards.length > 5 && (
        <div className="list-controls">
          <SearchBox label="Search dashboards" value={filter} onChange={setFilter} />
        </div>
      )}
      {dashboards &&
        folders.map((folder) => {
          const items = inFolder(folder.id);
          if (needle && !items.length) return null;
          return (
            <section key={folder.id} className="landing-section">
              <div className="landing-section-head">
                {renaming === folder.id ? (
                  <form
                    className="landing-tools"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void changeFolder(
                        `/api/v1/dashboard-folders/${folder.id}`,
                        'PATCH',
                        { name: renameValue },
                      );
                    }}
                  >
                    <input
                      className="studio-input"
                      aria-label="Folder name"
                      value={renameValue}
                      onChange={(event) => setRenameValue(event.target.value)}
                      required
                      maxLength={200}
                    />
                    <button
                      className="studio-button"
                      type="submit"
                      disabled={working}
                    >
                      Save
                    </button>
                    <button
                      className="studio-button"
                      type="button"
                      onClick={() => setRenaming(null)}
                    >
                      Cancel
                    </button>
                  </form>
                ) : (
                  <h2>
                    <Folder size={16} aria-hidden="true" /> {folder.name}
                    <span className="landing-count">{items.length}</span>
                  </h2>
                )}
                {user && renaming !== folder.id && (
                  <div className="landing-tools">
                    <button
                      className="landing-link"
                      type="button"
                      onClick={() => {
                        setRenaming(folder.id);
                        setRenameValue(folder.name);
                      }}
                    >
                      Rename
                    </button>
                    {deleting === folder.id ? (
                      <span className="list-confirm">
                        Its dashboards move out of the folder.
                        <button
                          className="landing-link"
                          type="button"
                          disabled={working}
                          aria-label={`Confirm deleting ${folder.name}`}
                          onClick={() => {
                            setDeleting(null);
                            void changeFolder(
                              `/api/v1/dashboard-folders/${folder.id}`,
                              'DELETE',
                            );
                          }}
                        >
                          Delete
                        </button>
                        <button
                          className="landing-link"
                          type="button"
                          // oxlint-disable-next-line jsx-a11y/no-autofocus -- the delete button is gone, so focus lands on the safe choice
                          autoFocus
                          onClick={() => setDeleting(null)}
                        >
                          Keep
                        </button>
                      </span>
                    ) : (
                      <button
                        className="landing-link"
                        type="button"
                        disabled={working}
                        onClick={() => setDeleting(folder.id)}
                      >
                        Delete
                      </button>
                    )}
                  </div>
                )}
              </div>
              {items.length ? (
                <div className="landing-cards">{cards(items)}</div>
              ) : (
                <p className="studio-muted">
                  No dashboards in this folder yet.
                </p>
              )}
            </section>
          );
        })}
      {dashboards && (
        <section className="landing-section">
          {folders.length > 0 && (
            <div className="landing-section-head">
              <h2>
                Other dashboards
                <span className="landing-count">{inFolder(null).length}</span>
              </h2>
            </div>
          )}
          <div className="landing-cards">
            {cards(inFolder(null))}
          </div>
        </section>
      )}
      {needle && dashboards && shown.length === 0 && (
        <p className="studio-muted">No dashboard matches “{filter}”.</p>
      )}
      {dashboards?.length === 0 && (
        <p className="studio-muted">
          No dashboards yet.{' '}
          {user ? (
            <>
              Create one with New dashboard, or import one somebody shared as a
              bundle from <Link href="/settings/bundles">Bundles</Link>.
            </>
          ) : (
            <>
              <Link href="/login?next=/">Sign in</Link> to create one.
            </>
          )}
        </p>
      )}
    </main>
  );
}
