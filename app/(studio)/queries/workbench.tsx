'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Save } from 'lucide-react';
import {
  api,
  ApiError,
  type ChartHost,
  type Dependent,
  type Network,
  type Preview,
  type QueryRecord,
  type QuerySummary,
  type QueryVersion,
  type ResultPage,
  type SchemaTable,
} from '../api';
import { SlowAdvice } from './slow-advice';
import { useSession } from '../session';
import { usePreference } from '../preference';
import { VisualizationsPanel, type Saved } from './visualizations-panel';
import {
  SqlEditor,
  fitEditorHeight,
  type Completion,
  type SqlEditorHandle,
} from '../sql-editor';
import { took } from '../time';
import {
  type Draft,
  emptyDraft,
  draftOf,
  slugify,
  codeOf,
  undeclared,
} from './workbench-draft';
import { AboutPanel } from './about-panel';
import { SchemaPanel } from './schema-panel';
import { ExtractForm } from './extract-form';
import { ParametersPanel } from './parameters-panel';
import { VersionsPanel } from './versions-panel';
import { FragmentTests } from './fragment-tests';
import { HelpTip } from '../help-tip';
import { formatSql } from '../sql-format';
import { ShareButton } from '../share';
import { ErrorBox, positionOf } from './error-box';
import { EditorTools } from './editor-tools';
import { NetworkSwitch, ParamChips } from './editor-foot-controls';
import { FragmentImpact } from './fragment-impact';
import { buildCompletions } from './completions';
import { MetaChips } from './meta-chips';
import { MoreMenu } from './more-menu';
import type { SqlPosition } from '@/lib/query/origin';
import { resultAddress } from '@/lib/commands';
import { useOrigin } from '../copy-field';
import { PreviewResult } from './preview-result';
import { ResultTabs, type Tab } from './results-tabs';
import { RunButton } from './run-button';
import { StoredResult } from './stored-result';
import {
  runCost,
  compactCount,
  dayCost,
  type RunCost,
} from '@/lib/query/run-cost';
import type { Suggestion } from '@/lib/viz/suggest';

/**
 * Where a query is written, run, saved and read back.
 *
 * One component for every case: a new query, an existing one being edited, and
 * an existing one being read by someone who cannot edit. What differs is which
 * controls are shown; the SQL, results and history read the same way for all.
 */

type ResultMode = 'stored' | 'preview';

/** The tab and result view a `?tab=` link asks for (older links included). */
function initialTabOf(
  creating: boolean,
  tab: string | undefined,
  chart: string | undefined,
): { tab: Tab; mode: ResultMode } {
  if (creating || tab === 'preview') return { tab: 'results', mode: 'preview' };
  if (tab === 'charts' && chart)
    return { tab: `chart:${chart}`, mode: 'stored' };
  if (tab === 'versions') return { tab: 'versions', mode: 'stored' };
  return { tab: 'results', mode: 'stored' };
}

export function Workbench({
  slug,
  initialTab,
  initialChart,
}: {
  slug: string | null;
  initialTab?: string;
  initialChart?: string;
}) {
  const router = useRouter();
  const { user } = useSession();
  const editor = Boolean(user);
  const creating = slug === null;

  const [query, setQuery] = useState<QueryRecord | null>(null);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [slugTouched, setSlugTouched] = useState(false);
  const [note, setNote] = useState('');
  const [networks, setNetworks] = useState<Network[]>([]);
  const [network, setNetwork] = useState('all');
  const [values, setValues] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState<ApiError | null>(null);
  // The SQL that failed, and where in it what was run began.
  const [failedSql, setFailedSql] = useState({ sql: '', from: 0 });
  const [running, setRunning] = useState(false);
  const [stored, setStored] = useState<ResultPage | null>(null);
  const [storedError, setStoredError] = useState<ApiError | null>(null);
  const [storing, setStoring] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  /** The SQL selected in the editor: Run runs only it. */
  const [selection, setSelection] = useState('');
  /** What the preview on screen is: rows or a plan, of the whole or a part. */
  const [previewOf, setPreviewOf] = useState<{
    explain: 'plan' | 'analyze' | null;
    selection: boolean;
  }>({ explain: null, selection: false });
  const runKeyRef = useRef<string | null>(null);
  const [storeError, setStoreError] = useState<ApiError | null>(null);
  const [saveError, setSaveError] = useState<ApiError | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>(
    () => initialTabOf(creating, initialTab, initialChart).tab,
  );
  const [resultMode, setResultMode] = useState<ResultMode>(
    () => initialTabOf(creating, initialTab, initialChart).mode,
  );
  const [charts, setCharts] = useState<Saved[] | null>(null);
  const [paramsOpen, setParamsOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [runMenu, setRunMenu] = useState(false);
  const [dashboards, setDashboards] = useState<ChartHost[]>([]);
  const schemaOpen = usePreference('cairn.workbench.schema', false);
  const wrapLines = usePreference('cairn.workbench.wrap', false);
  const [schemaResult, setSchemaResult] = useState<{
    network: string;
    tables: SchemaTable[];
    status: 'ready' | 'error';
  } | null>(null);
  const schemaNetwork = network === 'all' ? networks[0]?.id : network;
  const schema = useMemo(
    () =>
      schemaResult && schemaResult.network === schemaNetwork
        ? schemaResult.tables
        : [],
    [schemaResult, schemaNetwork],
  );
  const schemaStatus =
    schemaResult && schemaResult.network === schemaNetwork
      ? schemaResult.status
      : 'loading';
  const [lists, setLists] = useState<Array<{ name: string; type: string }>>([]);
  const [fragments, setFragments] = useState<QuerySummary[]>([]);
  const [versions, setVersions] = useState<QueryVersion[]>([]);
  const [selectedVersion, setSelectedVersion] = useState<number | null>(null);
  const [forkSlug, setForkSlug] = useState('');
  const [confirmArchive, setConfirmArchive] = useState(false);
  const sqlEditor = useRef<SqlEditorHandle>(null);

  // Bumped to read the query, its stored result or its history again.
  const [queryRevision, setQueryRevision] = useState(0);
  const [storedRevision, setStoredRevision] = useState(0);
  // What recent stored runs say it costs: shown next to Run, once there is history.
  const [cost, setCost] = useState<RunCost | null>(null);
  // How many data sources its recent stored runs were on.
  const [costSources, setCostSources] = useState(1);
  // A chart suggested from a result, for the New chart tab to open with.
  const [suggested, setSuggested] = useState<Suggestion | null>(null);
  const [versionsRevision, setVersionsRevision] = useState(0);

  // Re-read when the session changes too: an editor sees private queries a
  // reader gets a 404 for.
  useEffect(() => {
    if (!slug) return;
    let live = true;
    api<{ query: QueryRecord }>(`/api/v1/queries/${slug}`)
      .then(({ query: loaded }) => {
        if (!live) return;
        setQuery(loaded);
        setDraft(draftOf(loaded));
        setLoadError(null);
        if (loaded.kind === 'fragment') {
          setTab('results');
          setResultMode('preview');
        }
      })
      .catch((error: ApiError) => live && setLoadError(error));
    return () => {
      live = false;
    };
  }, [slug, user, queryRevision]);

  useEffect(() => {
    let live = true;
    api<{ networks: Network[] }>('/api/v1/networks')
      .then(({ networks: list }) => live && setNetworks(list))
      .catch(() => live && setNetworks([]));
    return () => {
      live = false;
    };
  }, []);

  // Bumped when a fragment is made from the selection, to list it.
  const [fragmentsRevision, setFragmentsRevision] = useState(0);
  useEffect(() => {
    if (!editor) return;
    let live = true;
    api<{ queries: QuerySummary[] }>('/api/v1/queries?kind=fragment')
      .then(({ queries }) => live && setFragments(queries))
      .catch(() => live && setFragments([]));
    return () => {
      live = false;
    };
  }, [editor, fragmentsRevision]);

  // For a fragment: the queries a new version would reach.
  const [dependents, setDependents] = useState<Dependent[] | null>(null);
  const isFragment = query?.kind === 'fragment';
  useEffect(() => {
    if (!slug || !isFragment) return;
    let live = true;
    api<{ dependents: Dependent[] }>(`/api/v1/queries/${slug}/dependents`)
      .then(({ dependents: list }) => live && setDependents(list))
      .catch(() => live && setDependents([]));
    return () => {
      live = false;
    };
  }, [slug, isFragment, queryRevision]);

  // The charts drawn from this query: each one a tab of its own.
  const hasCharts = query?.kind === 'query';
  useEffect(() => {
    if (!slug || !hasCharts) return;
    let live = true;
    api<{ visualizations: Saved[] }>(`/api/v1/queries/${slug}/visualizations`)
      .then(({ visualizations }) => live && setCharts(visualizations))
      .catch(() => live && setCharts([]));
    api<{ dashboards: ChartHost[] }>(`/api/v1/queries/${slug}/dashboards`)
      .then(({ dashboards: list }) => live && setDashboards(list))
      .catch(() => live && setDashboards([]));
    return () => {
      live = false;
    };
  }, [slug, hasCharts]);

  // The Run and More menus close on a click elsewhere, or Escape.
  useEffect(() => {
    if (!runMenu && !menuOpen) return;
    const close = (event: Event) => {
      if (
        event instanceof KeyboardEvent
          ? event.key === 'Escape'
          : !(event.target as Element).closest?.('.menu-anchor')
      ) {
        setRunMenu(false);
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [runMenu, menuOpen]);

  // Arriving from a dashboard tile: show the chart, not the SQL above it.
  const chartsLoaded = charts !== null;
  useEffect(() => {
    if (!initialChart || !chartsLoaded) return;
    requestAnimationFrame(() =>
      document
        .querySelector('.results-card')
        ?.scrollIntoView({ block: 'start' }),
    );
  }, [initialChart, chartsLoaded]);

  // Turning the selected SQL into a fragment of its own.
  // Fragments do not run on their own: only the queries a save reruns count.
  const reruns =
    dependents?.filter((entry) => entry.kind === 'query').length ?? 0;
  const [extracting, setExtracting] = useState<{
    start: number;
    end: number;
    text: string;
  } | null>(null);
  const [extractSlug, setExtractSlug] = useState('');
  const [extractTitle, setExtractTitle] = useState('');
  const [extractError, setExtractError] = useState<string | null>(null);
  const [extractHint, setExtractHint] = useState<string | null>(null);

  // The lists a query can read, for completion and the side panel.
  useEffect(() => {
    if (!editor) return;
    let live = true;
    api<{ lists: Array<{ name: string; type: string }> }>('/api/v1/lists')
      .then((answer) => live && setLists(answer.lists))
      .catch(() => live && setLists([]));
    return () => {
      live = false;
    };
  }, [editor]);

  // The schema of one data source: with "All", the first one's stands for the rest.
  useEffect(() => {
    if (!editor || !schemaNetwork) return;
    let live = true;
    api<{ tables: SchemaTable[] }>(
      `/api/v1/schema?network=${encodeURIComponent(schemaNetwork)}`,
    )
      .then(({ tables }) => {
        if (live)
          setSchemaResult({ network: schemaNetwork, tables, status: 'ready' });
      })
      .catch(() => {
        if (live)
          setSchemaResult({
            network: schemaNetwork,
            tables: [],
            status: 'error',
          });
      });
    return () => {
      live = false;
    };
  }, [editor, schemaNetwork]);

  const storedSearch = useMemo(() => {
    const search = new URLSearchParams({ network, limit: '10000' });
    for (const [name, value] of Object.entries(values)) {
      if (value !== '') search.set(`p.${name}`, value);
    }
    return search.toString();
  }, [network, values]);

  const origin = useOrigin();

  // Read whatever the tab: the header says when it last ran.
  const showsStored = query?.kind === 'query';
  useEffect(() => {
    if (!slug || !showsStored) return;
    let live = true;
    api<ResultPage>(`/api/v1/queries/${slug}/results?${storedSearch}`)
      .then((page) => {
        if (!live) return;
        setStored(page);
        setStoredError(null);
      })
      .catch((error: ApiError) => {
        if (!live) return;
        setStored(null);
        setStoredError(error);
      });
    return () => {
      live = false;
    };
  }, [slug, showsStored, storedSearch, storedRevision]);

  // Recent stored runs, for the cost hint next to Run. Editors only.
  useEffect(() => {
    if (!slug || !showsStored || !editor) return;
    let live = true;
    api<{ runs: Array<Parameters<typeof runCost>[0][number] & { network: string }> }>(
      `/api/v1/runs/history?${new URLSearchParams({ query: slug, window: '30d', limit: '30' })}`,
    )
      .then((page) => {
        if (!live) return;
        setCost(runCost(page.runs));
        setCostSources(new Set(page.runs.map((run) => run.network)).size);
      })
      .catch(() => live && setCost(null));
    return () => {
      live = false;
    };
  }, [slug, showsStored, editor, storedRevision]);

  // Read whatever the tab: the About panel lists the latest.
  const showsVersions = Boolean(slug);
  useEffect(() => {
    if (!slug || !showsVersions) return;
    let live = true;
    api<{ versions: QueryVersion[] }>(`/api/v1/queries/${slug}/versions`)
      .then(({ versions: list }) => live && setVersions(list))
      .catch(() => live && setVersions([]));
    return () => {
      live = false;
    };
  }, [slug, showsVersions, versionsRevision]);

  const update = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  // The sources it may run on: its own list when it has one (so the picker
  // follows an edit before it is saved), else every configured one.
  const runnable = useMemo(() => {
    const listed = draft.kind === 'query' ? draft.networks : null;
    if (!listed) return networks;
    const only = networks.filter((entry) => listed.includes(entry.id));
    return only.length ? only : networks;
  }, [networks, draft.kind, draft.networks]);
  const updateAbout = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    update(key, value);
    // A source it may no longer run on is not left selected.
    if (key === 'networks') {
      const listed = value as Draft['networks'];
      if (listed && network !== 'all' && !listed.includes(network))
        setNetwork('all');
    }
  };

  const sqlDirty =
    creating ||
    !query?.current ||
    draft.sql.trim() !== query.current.sql.trim() ||
    JSON.stringify(draft.parameters) !==
      JSON.stringify(query.current.parameters);
  const metaDirty =
    !creating &&
    query !== null &&
    (draft.title !== query.title ||
      draft.description !== query.description ||
      draft.visibility !== query.visibility ||
      draft.combine !== query.combine ||
      (draft.networks ?? []).join() !== (query.networks ?? []).join() ||
      draft.refreshSeconds !== query.refreshSeconds ||
      draft.timeoutSeconds !== query.timeoutSeconds ||
      draft.rowLimit !== query.rowLimit);
  const dirty = creating || sqlDirty || metaDirty;

  const supplied = useMemo(() => {
    const out: Record<string, unknown> = {};
    for (const parameter of draft.parameters) {
      const value = values[parameter.name];
      if (value !== undefined && value !== '') out[parameter.name] = value;
    }
    return out;
  }, [draft.parameters, values]);

  const run = useCallback(
    async (explain?: 'plan' | 'analyze') => {
      if (!editor || running) return;
      // A selection runs on its own, with the query's parameters.
      const part = selection.trim();
      const picked = part ? sqlEditor.current?.selection() : undefined;
      const from = picked ? picked.start + picked.text.search(/\S|$/) : 0;
      // This run's own token: Cancel stops exactly it, on whichever server.
      const runKey = crypto.randomUUID();
      runKeyRef.current = runKey;
      setRunning(true);
      setCancelled(false);
      if (tab === 'versions' || tab.startsWith('chart:') || tab === 'new')
        setTab('results');
      setResultMode('preview');
      setPreviewError(null);
      try {
        setPreview(
          await api<Preview>('/api/v1/run', {
            method: 'POST',
            body: {
              sql: part || draft.sql,
              parameters: draft.parameters,
              values: supplied,
              network,
              runKey,
              timeoutSeconds: draft.timeoutSeconds,
              query: slug ?? undefined,
              ...(explain ? { explain } : {}),
            },
          }),
        );
        setPreviewOf({ explain: explain ?? null, selection: Boolean(part) });
      } catch (error) {
        setPreview(null);
        if ((error as ApiError).details?.cancelled) setCancelled(true);
        else {
          setPreviewError(error as ApiError);
          setFailedSql({ sql: draft.sql, from });
        }
      } finally {
        runKeyRef.current = null;
        setRunning(false);
      }
    },
    [
      draft.parameters,
      draft.sql,
      draft.timeoutSeconds,
      editor,
      network,
      running,
      selection,
      slug,
      supplied,
      tab,
    ],
  );

  // Of no use once the SQL is edited: the place would be another one.
  const errorPosition = useMemo<SqlPosition | null>(() => {
    const position = positionOf(previewError);
    if (!position || failedSql.sql !== draft.sql) return null;
    const offset = failedSql.from + position.offset;
    const lines = draft.sql.slice(0, offset).split('\n');
    return {
      ...position,
      offset,
      line: lines.length,
      column: lines[lines.length - 1].length + 1,
    };
  }, [previewError, failedSql, draft.sql]);

  /** Formats the SQL in place, as one step Cmd/Ctrl+Z undoes. */
  const format = useCallback(() => {
    // The editor refuses to replace read-only text itself.
    sqlEditor.current?.replace(formatSql(draft.sql));
  }, [draft.sql]);

  /** Stops the preview this page started, or every stored run of the query. */
  const chartThis = (suggestion: Suggestion) => {
    setSuggested(suggestion);
    setTab('new');
  };

  const cancelRun = async (scope: 'preview' | 'stored') => {
    setCancelling(true);
    try {
      await api('/api/v1/runs/cancel', {
        method: 'POST',
        body:
          scope === 'preview'
            ? { runKey: runKeyRef.current ?? '' }
            : { query: slug ?? '' },
      });
    } catch {
      // Nothing was running any more: the run finished as it was cancelled.
    } finally {
      setCancelling(false);
      if (scope === 'stored') setStoredRevision((value) => value + 1);
    }
  };

  const save = useCallback(async () => {
    if (!editor || saving || !dirty) return;
    setSaving(true);
    setSaveError(null);
    try {
      if (creating) {
        const { query: created } = await api<{ query: QueryRecord }>(
          '/api/v1/queries',
          {
            method: 'POST',
            body: { ...draft, note: note || 'First version' },
          },
        );
        router.replace(`/queries/${created.slug}`);
        return;
      }
      if (metaDirty) {
        await api(`/api/v1/queries/${draft.slug}`, {
          method: 'PATCH',
          body: {
            title: draft.title,
            description: draft.description,
            visibility: draft.visibility,
            combine: draft.combine,
            timeoutSeconds: draft.timeoutSeconds,
            ...(draft.kind === 'query'
              ? {
                  refreshSeconds: draft.refreshSeconds,
                  rowLimit: draft.rowLimit,
                  networks: draft.networks,
                }
              : {}),
          },
        });
      }
      if (sqlDirty) {
        await api(`/api/v1/queries/${draft.slug}/versions`, {
          method: 'POST',
          body: { sql: draft.sql, parameters: draft.parameters, note },
        });
      }
      setNote('');
      setSavedAt(new Date().toISOString());
      setQueryRevision((value) => value + 1);
      setVersionsRevision((value) => value + 1);
    } catch (error) {
      setSaveError(error as ApiError);
    } finally {
      setSaving(false);
    }
  }, [
    creating,
    dirty,
    draft,
    editor,
    metaDirty,
    note,
    router,
    saving,
    sqlDirty,
  ]);

  const store = async () => {
    if (!slug) return;
    setStoring(true);
    setStoreError(null);
    try {
      await api(`/api/v1/queries/${slug}/run`, {
        method: 'POST',
        body: { network, values: supplied },
      });
    } catch (error) {
      if (!(error as ApiError).details?.cancelled)
        setStoreError(error as ApiError);
    } finally {
      setStoring(false);
      setStoredRevision((value) => value + 1);
    }
  };

  /** Opens the form for the selected SQL, or says to select some first. */
  const startExtract = () => {
    const selection = sqlEditor.current?.selection();
    if (!selection?.text.trim()) {
      setExtracting(null);
      setExtractHint(
        'Select the SQL to reuse — a subquery, a CTE body, or an expression — then try again.',
      );
      return;
    }
    setExtractHint(null);
    setExtractError(null);
    setExtracting(selection);
  };

  /**
   * Saves the selection as a fragment and puts `{{> slug}}` in its place.
   * The query itself still has to be saved to use it.
   */
  const extract = async (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!extracting) return;
    setExtractError(null);
    const text = extracting.text.trim();
    const used = new Set(
      [...text.matchAll(/\{\{\s*([a-z_][a-z0-9_]*)\s*\}\}/g)].map(
        (match) => match[1],
      ),
    );
    try {
      await api('/api/v1/queries', {
        method: 'POST',
        body: {
          slug: extractSlug,
          title: extractTitle || extractSlug,
          kind: 'fragment',
          visibility: draft.visibility,
          sql: text,
          parameters: draft.parameters.filter((entry) => used.has(entry.name)),
          note: `Taken out of ${draft.slug || 'a new query'}`,
        },
      });
      // Only replace what is still where it was selected.
      if (
        draft.sql.slice(extracting.start, extracting.end) === extracting.text
      ) {
        update(
          'sql',
          `${draft.sql.slice(0, extracting.start)}{{> ${extractSlug}}}${draft.sql.slice(extracting.end)}`,
        );
      }
      setExtracting(null);
      setExtractSlug('');
      setExtractTitle('');
      setExtractHint(
        `Saved as the fragment ${extractSlug}. Save this query to use it in place of the SQL it replaced.`,
      );
      setFragmentsRevision((value) => value + 1);
    } catch (error) {
      setExtractError((error as ApiError).message);
    }
  };

  const fork = async () => {
    if (!slug || !forkSlug) return;
    try {
      const { query: created } = await api<{ query: QueryRecord }>(
        `/api/v1/queries/${slug}/fork`,
        { method: 'POST', body: { slug: forkSlug } },
      );
      router.push(`/queries/${created.slug}`);
    } catch (error) {
      setSaveError(error as ApiError);
    }
  };

  const archive = async () => {
    if (!slug) return;
    try {
      await api(`/api/v1/queries/${slug}`, { method: 'DELETE' });
      router.push('/queries');
    } catch (error) {
      setSaveError(error as ApiError);
    }
  };

  const completions = useMemo<Completion[]>(
    () =>
      buildCompletions({
        lists,
        parameters: draft.parameters,
        slug: draft.slug,
        fragments,
        schema,
      }),
    [draft.parameters, draft.slug, fragments, lists, schema],
  );

  const columnsByTable = useMemo(
    () =>
      new Map(
        schema.map((table) => [
          table.name,
          table.columns.map((column) => column.name),
        ]),
      ),
    [schema],
  );

  if (loadError) {
    return (
      <main className="studio-page">
        <ErrorBox error={loadError} />
        <p>
          <Link href="/queries">Back to queries</Link>
        </p>
      </main>
    );
  }
  if (!creating && !query) {
    return (
      <main className="studio-page">
        <p className="studio-muted">Loading…</p>
      </main>
    );
  }
  if (creating && user === null) {
    return (
      <main className="studio-page">
        <p>
          Writing queries needs the editor password.{' '}
          <Link href="/login?next=/queries/new">Sign in</Link>
        </p>
      </main>
    );
  }

  // Archived, or built in: not to be changed here.
  const locked = Boolean(query?.archivedAt || query?.builtin);
  const readOnly = !editor || locked;
  const missing = undeclared(draft.sql, draft.parameters);
  const selected =
    versions.find((version) => version.version === selectedVersion) ?? null;
  const address = slug ? resultAddress(origin, slug, network, values) : null;

  const hasStored = !creating && draft.kind === 'query';
  // A run of this query in progress elsewhere — the scheduler's, say.
  const storedRunning = Boolean(
    stored?.networks.some((entry) => entry.lastAttempt?.status === 'running'),
  );
  const [refreshedBy] = dashboards
    .filter(
      (host) =>
        host.refreshSeconds !== null &&
        host.refreshSeconds < (draft.refreshSeconds ?? Infinity),
    )
    .sort((a, b) => a.refreshSeconds! - b.refreshSeconds!);
  const lastRun = stored?.networks
    .filter((entry) => entry.finishedAt)
    .sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''))[0];
  const runFailed = stored?.networks.some(
    (entry) => entry.lastAttempt?.status === 'failed',
  );
  const runStale = stored?.networks.some((entry) => entry.stale);
  const code = codeOf(draft.sql);
  const tables = schema
    .map((table) => table.name)
    .filter((name) => new RegExp(`\\b${name}\\b`, 'i').test(code));
  const usedFragments = [
    ...new Set(
      [...code.matchAll(/\{\{\s*>\s*([a-z0-9][a-z0-9-]*)/g)].map(
        (match) => match[1],
      ),
    ),
  ];
  const openChart = tab.startsWith('chart:')
    ? (charts?.find((entry) => entry.id === tab.slice(6)) ?? null)
    : null;
  const savedChart = (chart: Saved) => {
    setCharts((list) =>
      list?.some((entry) => entry.id === chart.id)
        ? list.map((entry) => (entry.id === chart.id ? chart : entry))
        : [...(list ?? []), chart],
    );
    setTab(`chart:${chart.id}`);
  };

  // Whether the selected tab is one that is drawn; if not, "Query results" stays
  // reachable by keyboard so the tab list is never skipped.
  const tabShown =
    tab === 'results' ||
    (tab === 'versions' && !creating) ||
    (tab === 'new' && editor && hasStored && !query?.archivedAt) ||
    Boolean(charts?.some((chart) => `chart:${chart.id}` === tab));

  return (
    <main
      className={[
        'studio-page workbench',
        editor ? '' : 'reader',
        editor && schemaOpen ? '' : 'no-schema',
      ].join(' ')}
    >
      {editor && schemaOpen && (
        <SchemaPanel
          schema={schema}
          status={schemaStatus}
          fragments={fragments}
          lists={lists}
          onInsert={(text) => sqlEditor.current?.insert(text)}
        />
      )}

      <section className="workbench-main">
        <header className="workbench-head">
          <div className="workbench-title">
            {readOnly ? (
              <h1>{draft.title}</h1>
            ) : (
              <input
                className="title-input"
                value={draft.title}
                placeholder="Untitled query"
                aria-label="Title"
                onChange={(event) => {
                  update('title', event.target.value);
                  if (creating && !slugTouched) {
                    update('slug', slugify(event.target.value));
                  }
                }}
              />
            )}
            <MetaChips
              scheduleCost={
                editor && cost && draft.refreshSeconds
                  ? dayCost(cost.medianMs, draft.refreshSeconds, costSources)
                  : null
              }
              creating={creating}
              draft={draft}
              update={update}
              onSlugTyped={() => setSlugTouched(true)}
              readOnly={readOnly}
              isFragment={isFragment}
              query={query}
              lastRun={lastRun}
              runFailed={runFailed}
              runStale={runStale}
              refreshedBy={refreshedBy}
              onShowStored={() => {
                setTab('results');
                setResultMode('stored');
              }}
            />
          </div>
          <div className="workbench-actions">
            {query && slug && (
              <ShareButton
                what="query"
                visibility={query.visibility}
                plainPath={`/queries/${slug}`}
                path={() =>
                  openChart
                    ? `/queries/${slug}?tab=charts&chart=${openChart.id}`
                    : `/queries/${slug}`
                }
                viewLabel={
                  openChart ? `the chart “${openChart.title}” open` : undefined
                }
                canEdit={!readOnly}
                onVisibility={async (visibility) => {
                  const { query: updated } = await api<{
                    query: QueryRecord;
                  }>(`/api/v1/queries/${slug}`, {
                    method: 'PATCH',
                    body: { visibility },
                  });
                  setQuery(updated);
                  setDraft((current) => ({ ...current, visibility }));
                }}
              />
            )}
            {!readOnly && (
              <>
                {dirty && !creating && (
                  <span className="dirty-mark">
                    Unsaved changes
                    {isFragment &&
                      sqlDirty &&
                      reruns > 0 &&
                      ` · saving reruns ${reruns} quer${reruns === 1 ? 'y' : 'ies'}`}
                  </span>
                )}
                {savedAt && !dirty && (
                  <span className="studio-muted">Saved</span>
                )}
                <input
                  className="studio-input note-input"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  placeholder={creating ? 'Note (optional)' : 'What changed?'}
                  aria-label="Version note"
                />
                <button
                  type="button"
                  className="studio-button primary"
                  disabled={!dirty || saving || !draft.title || !draft.slug}
                  onClick={() => void save()}
                  title="Cmd/Ctrl+S"
                >
                  <Save size={14} aria-hidden="true" />
                  {saving ? 'Saving…' : creating ? 'Create' : 'Save'}
                </button>
              </>
            )}
            {!creating && (
              <AboutPanel
                draft={draft}
                readOnly={readOnly}
                editor={editor}
                onUpdate={updateAbout}
                sources={networks}
                tables={tables}
                usedFragments={usedFragments}
                dependents={isFragment ? dependents : null}
                dashboards={hasStored ? dashboards : null}
                versions={versions}
                onOpenVersion={(version) => {
                  setTab('versions');
                  setSelectedVersion(version);
                }}
              />
            )}
            {editor && !creating && !query?.archivedAt && (
              <MoreMenu
                open={menuOpen}
                onToggle={() => setMenuOpen(!menuOpen)}
                forkSlug={forkSlug}
                onForkSlug={setForkSlug}
                onFork={() => void fork()}
                confirmArchive={confirmArchive}
                onConfirmArchive={setConfirmArchive}
                onArchive={query?.builtin ? undefined : () => void archive()}
              />
            )}
          </div>
        </header>

        <ErrorBox error={saveError} />

        {editor && isFragment && sqlDirty && dependents && (
          <FragmentImpact dependents={dependents} />
        )}

        <section
          id="query-editor"
          className="card editor-card"
          aria-label="Query editor"
        >
          <header className="card-head">
            <h2>
              Query editor <HelpTip topic="templates" />
            </h2>
            <EditorTools
              editor={editor}
              readOnly={readOnly}
              creating={creating}
              schemaOpen={schemaOpen}
              wrapLines={wrapLines}
              hasSelection={Boolean(selection.trim())}
              onFormat={format}
              onExtract={startExtract}
              onVersions={() => setTab('versions')}
            />
          </header>
          {extractHint && (
            <p className="studio-muted extract-hint">{extractHint}</p>
          )}
          {extracting && (
            <ExtractForm
              text={extracting.text}
              slug={extractSlug}
              title={extractTitle}
              error={extractError}
              onSlug={setExtractSlug}
              onTitle={setExtractTitle}
              onSubmit={(event) => void extract(event)}
              onCancel={() => setExtracting(null)}
            />
          )}

          <SqlEditor
            ref={sqlEditor}
            label="SQL"
            value={draft.sql}
            onChange={(sql) => update('sql', sql)}
            onRun={() => void run()}
            onSave={() => void save()}
            onFormat={format}
            onSelectionChange={setSelection}
            readOnly={readOnly}
            wrap={wrapLines}
            errorLine={errorPosition?.line}
            completions={completions}
            columns={columnsByTable}
            height={fitEditorHeight(draft.sql, 160, readOnly ? 320 : 480)}
          />
          <div className="editor-foot">
            {runnable.length > 1 || network !== 'all' ? (
              <NetworkSwitch
                runnable={runnable}
                network={network}
                onNetwork={setNetwork}
              />
            ) : null}
            <ParamChips
              parameters={draft.parameters}
              values={values}
              onValue={(name, value) =>
                setValues((current) => ({ ...current, [name]: value }))
              }
              readOnly={readOnly}
              missing={missing}
              paramsOpen={paramsOpen}
              onParamsOpen={setParamsOpen}
            />
            <span className="results-spacer" />
            {editor && cost && (
              <span
                className={`run-cost${cost.tone === 'warn' ? ' warn' : ''}`}
                title={`Over its last ${cost.runs} stored runs: median ${took(cost.medianMs)}, 95th percentile ${took(cost.p95Ms)}, ${Math.round(cost.limitShare * 100)}% of the time limit.`}
              >
                usually ~{took(cost.medianMs)}
                {cost.rows !== null && `, ${compactCount(cost.rows)} rows`}
                {cost.tone === 'warn' &&
                  ` · slowest ${Math.round(cost.limitShare * 100)}% of limit`}
              </span>
            )}
            {editor && slug && query?.current && (
              <SlowAdvice
                key={`${slug}:${network}`}
                slug={slug}
                network={network}
                values={supplied}
                warn={cost?.tone === 'warn'}
              />
            )}
            {editor && (
              <RunButton
                running={running}
                cancelling={cancelling}
                onCancel={() => void cancelRun('preview')}
                hasSelection={Boolean(selection.trim())}
                onRun={(explain) => void run(explain)}
                menuOpen={runMenu}
                onMenuOpen={setRunMenu}
                canStore={hasStored && !query?.archivedAt}
                storing={storing}
                sqlDirty={sqlDirty}
                onStore={() => {
                  setTab('results');
                  setResultMode('stored');
                  void store();
                }}
              />
            )}
          </div>
          {paramsOpen && (
            <ParametersPanel
              parameters={draft.parameters}
              onChange={(parameters) => update('parameters', parameters)}
              readOnly={readOnly}
              missing={missing}
              values={values}
              onValues={setValues}
            />
          )}
        </section>

        <section
          id="query-results"
          className="card results-card"
          aria-label="Query results"
        >
          <ResultTabs
            tab={tab}
            tabShown={tabShown}
            charts={charts}
            creating={creating}
            canAddChart={editor && hasStored && !query?.archivedAt}
            onTab={setTab}
            onNewChart={() => {
              setSuggested(null);
              setTab('new');
            }}
          />

          <div className="workbench-jump">
            <a href="#query-editor">↑ Back to SQL</a>
          </div>
          <div
            className="workbench-panel"
            role="tabpanel"
            id="query-tabpanel"
            aria-labelledby={
              tabShown ? `query-tab-${tab}` : 'query-tab-results'
            }
          >
            {tab === 'results' && (
              <>
                {hasStored && (
                  <div className="result-mode">
                    <fieldset className="segmented">
                      <legend className="sr-only">Which result</legend>
                      <button
                        type="button"
                        aria-pressed={resultMode === 'stored'}
                        title="The rows kept from the last stored run: what charts and dashboards read"
                        onClick={() => setResultMode('stored')}
                      >
                        Stored result
                      </button>
                      <button
                        type="button"
                        aria-pressed={resultMode === 'preview'}
                        title="A fresh run of the SQL as it is now; nothing is stored"
                        onClick={() => setResultMode('preview')}
                      >
                        Preview
                      </button>
                    </fieldset>
                    <HelpTip topic="results" />
                  </div>
                )}
                {hasStored && resultMode === 'stored' ? (
                  <StoredResult
                    stored={stored}
                    storedError={storedError}
                    storeError={storeError}
                    editor={editor}
                    canRun={!query?.archivedAt}
                    storing={storing}
                    storedRunning={storedRunning}
                    cancelling={cancelling}
                    onCancel={() => void cancelRun('stored')}
                    onStore={() => void store()}
                    onReload={() => setStoredRevision((value) => value + 1)}
                    sqlDirty={sqlDirty}
                    slug={draft.slug}
                    refreshSeconds={
                      refreshedBy?.refreshSeconds ?? draft.refreshSeconds
                    }
                    // As saved: that is what a script meets.
                    visibility={query?.visibility ?? draft.visibility}
                    title={query?.title ?? draft.title}
                    address={address}
                    onChart={chartThis}
                  />
                ) : (
                  <PreviewResult
                    preview={preview}
                    previewError={previewError}
                    errorPosition={errorPosition}
                    onErrorPosition={() =>
                      errorPosition &&
                      sqlEditor.current?.goTo(errorPosition.offset)
                    }
                    previewOf={previewOf}
                    name={draft.slug || 'preview'}
                    canChart={editor && hasStored && !query?.archivedAt}
                    onChart={chartThis}
                    running={running}
                    cancelled={cancelled}
                  />
                )}
              </>
            )}

            {tab.startsWith('chart:') &&
              slug &&
              (openChart ? (
                <VisualizationsPanel
                  key={openChart.id}
                  slug={slug}
                  editor={editor}
                  network={network}
                  chart={openChart}
                  hosts={dashboards}
                  onSaved={savedChart}
                  onDeleted={(id) => {
                    setCharts((list) =>
                      (list ?? []).filter((entry) => entry.id !== id),
                    );
                    setTab('results');
                  }}
                />
              ) : (
                <p className="studio-muted">
                  {charts === null
                    ? 'Loading…'
                    : 'This chart no longer exists.'}
                </p>
              ))}

            {tab === 'new' && slug && (
              <VisualizationsPanel
                key={suggested ? `new-${suggested.title}` : 'new'}
                slug={slug}
                editor={editor}
                network={network}
                chart={null}
                initial={suggested}
                hosts={dashboards}
                onSaved={savedChart}
                onDeleted={() => setTab('results')}
              />
            )}

            {tab === 'versions' && (
              <VersionsPanel
                versions={versions}
                selected={selected}
                onSelect={setSelectedVersion}
                draftSql={draft.sql}
                sqlDirty={sqlDirty}
                readOnly={readOnly}
                onLoad={(version) => {
                  update('sql', version.sql);
                  update('parameters', version.parameters);
                }}
              />
            )}
          </div>
        </section>
        {!readOnly && isFragment && slug && (
          <FragmentTests
            slug={slug}
            sql={draft.sql}
            parameters={draft.parameters}
            network={
              network === 'all' && networks.length === 1
                ? networks[0].id
                : network
            }
          />
        )}
      </section>
    </main>
  );
}
