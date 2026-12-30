'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { Database, LayoutGrid, Pencil } from 'lucide-react';
import { isAcceptedRangeValue } from '@/lib/viz/range';
import { dashboardTabs, FIRST_TAB } from '@/lib/viz/dashboard-tabs';
import { asText } from '@/lib/viz/text';
import { normalizeVariableValue } from '@/lib/viz/variable-value';
import {
  gridRows,
  gridTileHeight,
  compactGridBoxes,
  responsiveSpan,
  resolveGridBoxes,
  snapGridRow,
} from '@/lib/viz/dashboard-grid';
import { type WidgetPayload } from '../../viz/widget-tile';
import {
  api,
  ApiError,
  type DashboardRecord,
  type Network,
  type SavedVisualization,
} from '../api';
import {
  replaceHash,
  sectionIds,
  useDashboardSections,
  useHash,
  useNav,
} from '../nav';
import { useSession } from '../session';
import { refreshPlan } from './refresh-plan';
import { RefreshAll } from './refresh-all';
import { freshnessSummary } from './freshness-summary';
import { displayOrder, nextFailed } from './failed-tiles';
import {
  DashboardTabList,
  TAB_PANEL,
  tabId,
} from './dashboard-tab-list';
import { useGridEdit } from './use-grid-edit';
import { EditBar } from './edit-bar';
import { HeadingCell, ImageCell, TextCell } from './dashboard-cells';
import { EditDrawer } from './edit-drawer';
import { useDashboardData } from './use-dashboard-data';
import { ResizeHandles } from './resize-handles';
import { LOADING, payloads, readsOf, type DraftWidget } from './widget-data';
import { VariableBar } from './variable-bar';
import {
  type CodedChart,
  type TileLink,
  VisualizationWidget,
} from './visualization-widget';
import { TileToolbar } from './tile-toolbar';
import { LockedButton } from '../locked-link';
import { ShareButton } from '../share';
import { SavedViews } from './saved-views';
import { DataDialog } from './data-dialog';
import { chartAddress } from '@/lib/commands';
import { SeveralVariables } from '../../viz/several';
import { CodeDialog } from '../code-dialog';
import { useOrigin } from '../copy-field';
import { EmbedDialog, type EmbedFilter } from './embed-dialog';
import { uploadImage } from './image-tile';
import { editHistory, type EditSettings } from './edit-history';

/** Smooth scrolling, unless the reader asked for less motion. */
const scrollBehavior = (): ScrollBehavior =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 'auto'
    : 'smooth';

/**
 * A dashboard: its variables across the top, its widgets on the grid below.
 *
 * Readers change variables — the range, the network, a selected client — and
 * the whole grid follows, every widget reading the same stored results. An
 * editor can switch to the layout editor: add charts from any query, reorder,
 * resize, link a chart's clicks to a variable, and save.
 */

export function DashboardView({
  slug,
  initialVars,
  initialEditing,
}: {
  slug: string;
  initialVars: Record<string, string>;
  initialEditing: boolean;
}) {
  const router = useRouter();
  const { user } = useSession();
  const { dashboardsChanged } = useNav();
  const [dashboard, setDashboard] = useState<DashboardRecord | null>(null);
  const [imageError, setImageError] = useState('');
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [revision, setRevision] = useState(0);
  const [networks, setNetworks] = useState<Network[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  // The chart whose embed links are being managed, for an editor.
  const [showingData, setShowingData] = useState(false);
  // The failed tile last gone to from the summary line.
  const lastFailed = useRef<string | null>(null);
  // The failed tile to go to once the tab that holds it is drawn.
  const awaitedTile = useRef<string | null>(null);
  const shownTab = useRef<string | undefined>(undefined);
  const hash = useHash();
  const [embedding, setEmbedding] = useState<{
    id: string;
    title: string;
  } | null>(null);
  // The chart whose address for scripts is shown.
  const [coding, setCoding] = useState<CodedChart | null>(null);
  const origin = useOrigin();
  const [editing, setEditing] = useState(initialEditing);
  const [history, dispatchEdit] = useReducer(editHistory, {
    present: { draft: null, settings: null },
    past: [],
    future: [],
  });
  const { draft, settings } = history.present;
  const setDraft = useCallback(
    (value: React.SetStateAction<DraftWidget[] | null>) =>
      dispatchEdit({ type: 'draft', value }),
    [],
  );
  const setSettings = useCallback(
    (value: React.SetStateAction<EditSettings | null>) =>
      dispatchEdit({ type: 'settings', value }),
    [],
  );
  useEffect(() => {
    if (!editing) return;
    const handleKey = (event: KeyboardEvent) => {
      const element = event.target as HTMLElement | null;
      if (
        element?.isContentEditable ||
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(element?.tagName ?? '')
      )
        return;
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.key.toLowerCase() !== 'z'
      )
        return;
      event.preventDefault();
      dispatchEdit({ type: event.shiftKey ? 'redo' : 'undo' });
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [editing]);
  const [catalog, setCatalog] = useState<SavedVisualization[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // The editor's own state: which drawer is open and on what, the chart
  // picker, a tile being dragged and where it would land.
  const [panel, setPanel] = useState<'tile' | 'variables' | 'settings' | null>(
    null,
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [copiedWidget, setCopiedWidget] = useState<DraftWidget | null>(null);
  const [picking, setPicking] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  // Dense grid rows need to reflect the tile's actual rendered chrome: legends,
  // notes and wrapped section text vary, so a height estimate can overlap them.
  const tileNodes = useRef(new Map<string, HTMLElement>());
  const [tileRows, setTileRows] = useState<Record<string, number>>({});
  const [gridViewport, setGridViewport] = useState(1200);
  const [gridSize, setGridSize] = useState({ step: 1, gap: 4 });

  const updateWidget = (next: DraftWidget) =>
    setDraft(
      (current) =>
        current?.map((entry) => (entry.id === next.id ? next : entry)) ??
        current,
    );
  const {
    dragging,
    placement,
    announcement,
    endDrag,
    beginSpatialDrag,
    updateSpatialDrag,
    finishSpatialDrag,
    keyboardEdit,
    cancelKeyboardEdit,
    endKeyboardEdit,
    resizeSpatial,
    settledDraft,
  } = useGridEdit({ draft, setDraft, tileNodes, gridSize, updateWidget });

  useEffect(() => {
    const update = () => setGridViewport(window.innerWidth);
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  // The dashboard's sections: one per heading, plus, when they are tabs, the
  // tiles above the first one. Anchors here, links in the sidebar.
  const tabbed = Boolean(dashboard?.firstTab);
  const sections = useMemo(() => {
    const all = dashboardTabs(
      dashboard?.widgets ?? [],
      dashboard?.firstTab ?? '',
      gridSize.step,
    ).filter((section) => tabbed || section.heading);
    const ids = sectionIds(all.map((section) => section.title));
    return all.map((section, at) => ({ ...section, id: ids[at] }));
  }, [dashboard, tabbed, gridSize.step]);
  // One tab alone is a page. The editor always shows the whole of it.
  const openTab =
    tabbed && !editing && sections.length > 1
      ? (sections.find((section) => section.id === hash) ?? sections[0])
      : undefined;
  const openTabId = openTab?.id;

  useLayoutEffect(() => {
    const measure = () => {
      const next: Record<string, number> = {};
      const grid = tileNodes.current.values().next().value?.parentElement;
      if (grid) {
        const style = getComputedStyle(grid);
        const columnGap = parseFloat(style.columnGap) || 0;
        const gap = parseFloat(style.getPropertyValue('--grid-row-gap')) || 0;
        const step = Math.max(
          1,
          Math.round((grid.getBoundingClientRect().width + columnGap) / 12),
        );
        setGridSize((current) =>
          current.step === step && current.gap === gap
            ? current
            : { step, gap },
        );
      }
      for (const [id, node] of tileNodes.current) {
        const content =
          node.querySelector<HTMLElement>(':scope > .chart-card') ?? node;
        const height = content.getBoundingClientRect().height;
        const gap =
          parseFloat(
            getComputedStyle(node.parentElement!).getPropertyValue(
              '--grid-row-gap',
            ),
          ) || 0;
        if (height > 0)
          next[id] = gridRows(
            height,
            gap,
            node.classList.contains('dashboard-heading') ||
              (!editing && gridViewport <= 640)
              ? 1
              : gridSize.step,
          );
      }
      setTileRows((current) => {
        const ids = Object.keys(next);
        if (
          ids.length === Object.keys(current).length &&
          ids.every((id) => current[id] === next[id])
        )
          return current;
        return next;
      });
    };
    const observer = new ResizeObserver(measure);
    const grid = tileNodes.current.values().next().value?.parentElement;
    if (grid) observer.observe(grid);
    for (const node of tileNodes.current.values()) observer.observe(node);
    measure();
    return () => observer.disconnect();
  }, [
    dashboard,
    draft,
    editing,
    openTabId,
    gridSize.step,
    gridSize.gap,
    gridViewport,
  ]);

  // Another tab opens at its top, not as far down as the last one was read:
  // or at the failed tile it was opened for.
  useEffect(() => {
    const before = shownTab.current;
    shownTab.current = openTabId;
    const tile = awaitedTile.current;
    awaitedTile.current = null;
    if (!openTabId || !before || before === openTabId) return;
    const node = tile ? tileNodes.current.get(tile) : undefined;
    if (node) {
      node.focus({ preventScroll: true });
      node.scrollIntoView({ behavior: 'instant', block: 'start' });
      return;
    }
    const panel = document.getElementById(TAB_PANEL);
    const bar = document.querySelector('.dashboard-vars');
    if (!panel || !bar) return;
    const under =
      panel.getBoundingClientRect().top - bar.getBoundingClientRect().bottom;
    if (under < 0) window.scrollBy({ top: under - 14, behavior: 'instant' });
  }, [openTabId]);

  useEffect(() => {
    let live = true;
    api<{ dashboard: DashboardRecord }>(`/api/v1/dashboards/${slug}`)
      .then(({ dashboard: loaded }) => {
        if (!live) return;
        setDashboard(loaded);
        setLoadError(null);
      })
      .catch((error: ApiError) => live && setLoadError(error));
    return () => {
      live = false;
    };
  }, [slug, user, revision]);

  const {
    requested,
    setRequestedNow,
    requestedRef,
    data,
    dataError,
    loadedKey,
    setPoke,
    runs,
    requestKey,
  } = useDashboardData({
    slug,
    initialVars,
    revision,
    username: user?.username ?? '',
    editing,
  });

  useEffect(() => {
    let live = true;
    api<{ networks: Network[] }>('/api/v1/networks')
      .then(({ networks: list }) => live && setNetworks(list))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!editing || !user) return;
    let live = true;
    api<{ visualizations: SavedVisualization[] }>('/api/v1/visualizations')
      .then(({ visualizations }) => live && setCatalog(visualizations))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [editing, user]);

  // What the variable bar shows: the choice made here at once, over the
  // values the last response resolved.
  const vars = useMemo(() => {
    const out: Record<string, string | undefined> = { ...data?.vars };
    for (const [name, value] of Object.entries(requested)) {
      const variable = dashboard?.variables.find(
        (entry) => entry.name === name,
      );
      if (
        variable?.type === 'network' &&
        variable.networks &&
        value &&
        value !== 'all' &&
        !variable.networks.includes(value)
      )
        continue;
      // The server answers with the default instead: show what it drew.
      if (
        variable?.type === 'range' &&
        value &&
        !isAcceptedRangeValue(variable, value)
      )
        continue;
      if (value !== undefined || !data)
        out[name] = normalizeVariableValue(variable, value);
    }
    for (const variable of dashboard?.variables ?? [])
      if (variable.type === 'network' && variable.fixed)
        out[variable.name] = variable.default;
    return out;
  }, [data, requested, dashboard]);
  const network =
    (dashboard?.variables.find((variable) => variable.type === 'network') &&
      vars[
        dashboard.variables.find((variable) => variable.type === 'network')
          ?.name ?? ''
      ]) ||
    'all';

  const setVar = useCallback(
    (name: string, value: string | undefined, target?: string) => {
      if (target && target !== slug) {
        router.push(
          `/dashboards/${target}?${new URLSearchParams(value ? { [name]: value } : {})}`,
        );
        return;
      }
      const variable = dashboard?.variables.find(
        (entry) => entry.name === name,
      );
      const next = {
        ...requestedRef.current,
        [name]: normalizeVariableValue(variable, value || undefined),
      };
      setRequestedNow(next);
      // The address follows without a navigation: nothing on the server
      // needs to render again for a variable to change.
      const params = new URLSearchParams();
      for (const [key, entry] of Object.entries(next))
        if (entry) params.set(key, entry);
      window.history.replaceState(
        window.history.state,
        '',
        `/dashboards/${slug}${params.size ? `?${params}` : ''}${window.location.hash}`,
      );
    },
    [router, slug, dashboard, requestedRef, setRequestedNow],
  );
  const followLink = useCallback(
    (link: TileLink, row: Record<string, unknown>) => {
      const value = row[link.column];
      if (value !== null && value !== undefined)
        setVar(link.var, asText(value), link.dashboard);
    },
    [setVar],
  );

  const startEditing = () => {
    if (!dashboard) return;
    setDraft(dashboard.widgets);
    setSettings({
      title: dashboard.title,
      description: dashboard.description,
      visibility: dashboard.visibility,
      variables: dashboard.variables,
      firstTab: dashboard.firstTab,
      refreshSeconds: dashboard.refreshSeconds,
    });
    setEditing(true);
  };

  const variablesNow = settings?.variables ?? dashboard?.variables;
  const several = useMemo(
    () =>
      (variablesNow ?? [])
        .filter((variable) => variable.multiple)
        .map((variable) => variable.name),
    [variablesNow],
  );

  // Opened with ?edit=1: enter the editor once the dashboard has loaded.
  const editorReady = editing && dashboard && user && !draft;
  if (editorReady) {
    startEditing();
  }

  const save = async () => {
    if (!draft || !settings) return;
    // Which tab holds a tile depends on where it is, so every tile needs a place.
    const widgetsToSave =
      (settings.firstTab === null ? draft : settledDraft()) ?? draft;
    setSaving(true);
    setSaveError(null);
    try {
      await api(`/api/v1/dashboards/${slug}`, {
        method: 'PATCH',
        body: {
          ...settings,
          firstTab:
            settings.firstTab === null
              ? null
              : settings.firstTab.trim() || FIRST_TAB,
        },
      });
      await api(`/api/v1/dashboards/${slug}/widgets`, {
        method: 'PUT',
        body: {
          widgets: widgetsToSave.map((widget) => ({
            kind: widget.kind,
            visualization: widget.visualization?.id,
            text: widget.text,
            width: widget.width,
            height: widget.height,
            options: widget.options,
          })),
        },
      });
      setEditing(false);
      setDraft(null);
      setSettings(null);
      setPanel(null);
      setSelected(null);
      setPicking(false);
      setRevision((value) => value + 1);
      dashboardsChanged();
    } catch (error) {
      setSaveError((error as ApiError).message);
    } finally {
      setSaving(false);
    }
  };

  const archive = async () => {
    try {
      await api(`/api/v1/dashboards/${slug}`, { method: 'DELETE' });
      dashboardsChanged();
      router.push('/');
    } catch (error) {
      setSaveError((error as ApiError).message);
    }
  };

  const anchorOf = new Map(
    sections.map((section) => [section.heading?.id ?? '', section.id]),
  );
  useDashboardSections(
    slug,
    sections.map(({ id, title }) => ({ id, title })),
    openTabId,
  );

  // A tile just added is scrolled to and flashed, so it is found at once.
  useEffect(() => {
    if (!added) return;
    const cell = document.querySelector(`[data-widget="${added}"]`);
    cell?.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
    const timer = setTimeout(() => setAdded(null), 1600);
    return () => clearTimeout(timer);
  }, [added]);

  useEffect(() => {
    if (!panel) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPanel(null);
        setSelected(null);
      }
    };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [panel]);

  if (loadError) {
    return (
      <main className="studio-page">
        <p className="studio-error">{loadError.message}</p>
        <p>
          <Link href="/">All dashboards</Link>
        </p>
      </main>
    );
  }
  if (!dashboard) {
    return (
      <main className="studio-page">
        <p className="studio-muted">Loading…</p>
      </main>
    );
  }

  const widgets: DraftWidget[] = editing && draft ? draft : dashboard.widgets;
  const variables =
    editing && settings ? settings.variables : dashboard.variables;
  const payloadOf = (widget: DraftWidget): WidgetPayload | null => {
    if (editing) return null;
    const entry = data?.widgets.find((candidate) => candidate.id === widget.id);
    if (!entry) return dataError ?? LOADING;
    // Nothing to fetch for it; the tile draws its blurred stand-in.
    if (entry.state === 'hidden') return LOADING;
    if (
      entry.state !== 'ok' &&
      entry.state !== 'error' &&
      entry.state !== 'private'
    )
      return null;
    let payload = payloads.get(entry);
    if (!payload) {
      payload =
        entry.state === 'ok'
          ? { state: 'ok', data: entry.data }
          : entry.state === 'private'
            ? { state: 'private' }
            : { state: 'error', error: entry.error };
      payloads.set(entry, payload);
    }
    return payload;
  };

  // The variables whose new values are still on their way.
  const loading = data !== null && loadedKey !== requestKey;
  const pendingVars = new Set(
    loading
      ? Object.keys(requested).filter(
          (name) => (requested[name] ?? null) !== (data?.vars[name] ?? null),
        )
      : [],
  );
  const networkVar = variables.find((variable) => variable.type === 'network');
  const allowedSources = networkVar?.networks
    ? networks
        .filter((source) => networkVar.networks!.includes(source.id))
        .map((source) => source.id)
    : undefined;
  const chosenNetwork = networkVar?.fixed
    ? (networkVar.default ?? network)
    : network;
  const previewNetwork =
    allowedSources && !allowedSources.length
      ? '__unavailable'
      : chosenNetwork === 'all' &&
          networkVar?.stack === false &&
          allowedSources?.length
        ? allowedSources[0]
        : allowedSources &&
            chosenNetwork !== 'all' &&
            !allowedSources.includes(chosenNetwork)
          ? allowedSources[0]
          : chosenNetwork;
  const busyOf = (widget: DraftWidget): 'running' | 'updating' | undefined => {
    const visualization = widget.visualization;
    if (!visualization || editing) return undefined;
    if (runs.get(visualization.query)?.running) return 'running';
    if (!pendingVars.size) return undefined;
    const reads = readsOf(visualization);
    for (const name of pendingVars) {
      if (
        reads.has(name) ||
        name === networkVar?.name ||
        name === widget.options.requires
      )
        return 'updating';
    }
    return undefined;
  };
  // What a chart still needs chosen before it can show data: the dashboard's
  // variables it reads, or the one its tile requires, while they are empty.
  const waitingOf = (widget: DraftWidget): string | undefined => {
    const visualization = widget.visualization;
    if (editing || !visualization) return undefined;
    const needed = new Set(readsOf(visualization));
    if (widget.options.requires) needed.add(widget.options.requires);
    const unset = variables.filter(
      (variable) => needed.has(variable.name) && !vars[variable.name],
    );
    return unset.length
      ? `Choose ${unset.map((variable) => (variable.label || variable.name).toLowerCase()).join(', ')}`
      : undefined;
  };
  // A tile whose filter is not chosen yet is kept out of the data; a chart is
  // still drawn, blurred, in its place (see WidgetTile), anything else is hidden.
  const hidden = (widget: DraftWidget) =>
    !editing &&
    widget.kind !== 'visualization' &&
    data?.widgets.find((candidate) => candidate.id === widget.id)?.state ===
      'hidden';
  // Only charts drawn with their data can be gone to as failed.
  const summary = freshnessSummary(
    data,
    new Set(
      widgets
        .filter((widget) => widget.kind === 'visualization' && !waitingOf(widget))
        .map((widget) => widget.id),
    ),
  );
  const failedTiles = new Set(summary?.failed);
  const goToNextFailed = () => {
    if (openTab) {
      const order = sections.flatMap((section) =>
        section.widgets.map((widget) => widget.id),
      );
      const id = nextFailed(order, failedTiles, lastFailed.current);
      const holder = sections.find((section) =>
        section.widgets.some((widget) => widget.id === id),
      );
      if (id && holder && holder.id !== openTab.id) {
        lastFailed.current = id;
        awaitedTile.current = id;
        replaceHash(holder.id);
        return;
      }
    }
    const order = displayOrder(
      [...tileNodes.current].map(([id, node]) => ({
        id,
        top: node.offsetTop,
        left: node.offsetLeft,
      })),
    );
    const id = nextFailed(order, failedTiles, lastFailed.current);
    const node = id ? tileNodes.current.get(id) : undefined;
    if (!node) return;
    lastFailed.current = id;
    node.focus({ preventScroll: true });
    node.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
  };
  // What is drawn: the open tab, or everything. The tab bears its heading's
  // name, so the heading itself is only drawn for its note.
  const drawn = openTab
    ? [
        ...(openTab.heading?.options.note ? [openTab.heading] : []),
        ...openTab.widgets,
      ]
    : widgets;
  const tabsInDraft = editing && settings !== null && settings.firstTab !== null;
  const firstTiles =
    tabsInDraft && dashboardTabs(widgets, '', gridSize.step)[0].heading === null;
  const layoutBoxes = drawn.flatMap((widget) => {
    const layout = widget.options.layout;
    if (!layout || hidden(widget)) return [];
    const width = responsiveSpan(
      widget.kind === 'text' && !widget.options.textStyle ? 12 : widget.width,
      gridViewport,
    );
    return [
      {
        id: widget.id,
        ...layout,
        row:
          layout.unit === 'cells'
            ? layout.row * gridSize.step
            : snapGridRow(layout.row, gridSize.step),
        column: Math.min(layout.column, 12 - width),
        width,
        height: tileRows[widget.id] ?? 1,
      },
    ];
  });
  const resolvedBoxes = resolveGridBoxes(layoutBoxes);
  const layoutMeasured = layoutBoxes.every(
    (box) => tileRows[box.id] !== undefined,
  );
  const resolvedLayout = new Map(
    (layoutMeasured ? compactGridBoxes(resolvedBoxes) : resolvedBoxes).map(
      (box) => [box.id, box],
    ),
  );

  const dirty =
    editing &&
    draft !== null &&
    settings !== null &&
    (JSON.stringify(draft) !== JSON.stringify(dashboard.widgets) ||
      settings.title !== dashboard.title ||
      settings.description !== dashboard.description ||
      settings.visibility !== dashboard.visibility ||
      settings.firstTab !== dashboard.firstTab ||
      settings.refreshSeconds !== dashboard.refreshSeconds ||
      JSON.stringify(settings.variables) !==
        JSON.stringify(dashboard.variables));

  const leave = () => {
    setEditing(false);
    setDraft(null);
    setSettings(null);
    setPanel(null);
    setSelected(null);
    setPicking(false);
    setConfirmLeave(false);
    router.replace(`/dashboards/${slug}${window.location.hash}`, {
      scroll: false,
    });
  };

  const removeWidget = (id: string) => {
    setDraft(
      (current) => current?.filter((entry) => entry.id !== id) ?? current,
    );
    if (selected === id) {
      setSelected(null);
      setPanel(null);
    }
  };
  const addWidget = (widget: DraftWidget) => {
    setDraft((current) => [...(current ?? []), widget]);
    setAdded(widget.id);
  };
  const duplicateWidget = (widget: DraftWidget) => {
    const bottom = Math.max(
      0,
      ...[...resolvedLayout.values()].map((box) => box.row + box.height),
    );
    const layout = widget.options.layout;
    addWidget({
      ...widget,
      id: `new-${crypto.randomUUID()}`,
      local: true,
      options: {
        ...widget.options,
        layout: {
          column: layout?.column ?? 0,
          row: Math.ceil(bottom / gridSize.step),
          unit: 'cells',
          ...((widget.kind === 'visualization' || widget.options.textStyle) &&
          layout?.rows
            ? { rows: layout.rows }
            : {}),
        },
      },
    });
  };
  const addChart = (visualization: SavedVisualization) => {
    setPicking(false);
    addWidget({
      id: `new-${Date.now()}`,
      local: true,
      kind: 'visualization',
      visualization,
      text: '',
      width: visualization.type === 'number' ? 3 : 6,
      height: visualization.type === 'number' ? 120 : 280,
      options: {},
    });
  };
  const addHeading = () =>
    addWidget({
      id: `new-${Date.now()}`,
      local: true,
      kind: 'text',
      visualization: null,
      text: settings?.firstTab == null ? 'New section' : 'New tab',
      width: 12,
      height: 80,
      options: {},
    });
  // The picture goes up first, so the tile is never added without one.
  const addImage = async (file: File | undefined) => {
    if (!file) return;
    setImageError('');
    try {
      const id = await uploadImage(file);
      addWidget({
        id: `new-${crypto.randomUUID()}`,
        local: true,
        kind: 'image',
        visualization: null,
        text: id,
        width: 4,
        height: 240,
        options: { fit: 'contain' },
      });
    } catch (failure) {
      setImageError((failure as Error).message);
    }
  };
  const addText = () =>
    addWidget({
      id: `new-${crypto.randomUUID()}`,
      local: true,
      kind: 'text',
      visualization: null,
      text: 'Add your text here.',
      width: 4,
      height: 240,
      options: { textStyle: 'plain' },
    });

  const selectedWidget = draft?.find((entry) => entry.id === selected) ?? null;

  return (
    <SeveralVariables value={several}>
    <main
      className={`studio-page dashboard-page${editing ? ' is-editing' : ''}${editing && settings && panel ? ' with-drawer' : ''}`}
    >
      {editing && settings && (
        <EditBar
          dirty={dirty}
          canUndo={history.past.length > 0}
          canRedo={history.future.length > 0}
          onUndo={() => dispatchEdit({ type: 'undo' })}
          onRedo={() => dispatchEdit({ type: 'redo' })}
          canPaste={copiedWidget !== null}
          onPaste={() => copiedWidget && duplicateWidget(copiedWidget)}
          picking={picking}
          onPicking={setPicking}
          catalog={catalog}
          onChart={addChart}
          onHeading={addHeading}
          tabbed={settings.firstTab !== null}
          onText={addText}
          onImage={addImage}
          imageError={imageError}
          panel={panel}
          onPanel={(name) => {
            setSelected(null);
            setPanel(panel === name ? null : name);
          }}
          variableCount={settings.variables.length}
          confirmLeave={confirmLeave}
          onConfirmLeave={setConfirmLeave}
          onLeave={leave}
          saving={saving}
          onSave={() => void save()}
        />
      )}

      {editing && (
        <p className="dashboard-edit-hint">
          Drag a tile to move it, or its edges to resize it. The arrow keys on a
          handle make precise changes.
        </p>
      )}

      <header className="page-head">
        <div className="page-head-text">
          {editing && settings ? (
            <>
              <input
                className="title-input inline-edit"
                aria-label="Dashboard title"
                value={settings.title}
                onChange={(event) =>
                  setSettings({ ...settings, title: event.target.value })
                }
              />
              <textarea
                className="inline-edit description-edit"
                aria-label="Description"
                placeholder="What this dashboard shows"
                rows={2}
                value={settings.description}
                onChange={(event) =>
                  setSettings({ ...settings, description: event.target.value })
                }
              />
            </>
          ) : (
            <>
              <h1>{dashboard.title}</h1>
              {dashboard.description && (
                <p className="studio-muted">{dashboard.description}</p>
              )}
            </>
          )}
        </div>
        {!editing && (
          <div className="workbench-actions">
            <button
              type="button"
              className="studio-button"
              onClick={() => setShowingData(true)}
            >
              <Database size={13} aria-hidden="true" /> Data
            </button>
            <ShareButton
              what="dashboard"
              visibility={dashboard.visibility}
              plainPath={`/dashboards/${slug}`}
              path={() =>
                window.location.pathname +
                window.location.search +
                (openTabId ? `#${openTabId}` : '')
              }
              viewLabel="the filters as they are now"
              canEdit={Boolean(user)}
              bundleHref={
                user ? `/api/v1/dashboards/${slug}/bundle` : undefined
              }
              onVisibility={async (visibility) => {
                await api(`/api/v1/dashboards/${slug}`, {
                  method: 'PATCH',
                  body: { visibility },
                });
                setDashboard((current) =>
                  current ? { ...current, visibility } : current,
                );
              }}
            />
            <LockedButton
              className="studio-button"
              title="Edit dashboard"
              locked={user === null}
              onClick={startEditing}
            >
              <Pencil size={13} aria-hidden="true" /> Edit
            </LockedButton>
          </div>
        )}
      </header>
      {saveError && <p className="studio-error">{saveError}</p>}

      <VariableBar
        slug={slug}
        variables={variables}
        vars={vars}
        networks={networks}
        actions={
          !editing && dashboard.variables.length > 0 ? (
            <SavedViews
              slug={slug}
              variables={dashboard.variables}
              networks={networks}
              vars={Object.fromEntries(
                dashboard.variables.map((variable) => [
                  variable.name,
                  vars[variable.name],
                ]),
              )}
              editable={Boolean(user)}
              onApply={(values) => {
                const next = Object.fromEntries(
                  dashboard.variables.map((variable) => [
                    variable.name,
                    normalizeVariableValue(variable, values[variable.name]),
                  ]),
                );
                setRequestedNow(next);
                const params = new URLSearchParams();
                for (const [key, value] of Object.entries(next))
                  if (value) params.set(key, value);
                window.history.replaceState(
                  window.history.state,
                  '',
                  `/dashboards/${slug}${params.size ? `?${params}` : ''}${window.location.hash}`,
                );
              }}
            />
          ) : undefined
        }
        freshnessSummary={summary}
        onNextFailed={goToNextFailed}
        freshnessAction={
          user && !editing && data
            ? (() => {
                const plan = refreshPlan(widgets, data.widgets);
                return (
                  <RefreshAll
                    tiles={plan.tiles}
                    runs={plan.runs}
                    onDone={() => setPoke((value) => value + 1)}
                  />
                );
              })()
            : undefined
        }
        tabs={
          openTab && (
            <DashboardTabList
              tabs={sections.map((section) => ({
                id: section.id,
                title: section.title,
                failed: section.widgets.filter((widget) =>
                  failedTiles.has(widget.id),
                ).length,
              }))}
              active={openTab.id}
              onSelect={replaceHash}
            />
          )
        }
        onChange={(name, value) => setVar(name, value)}
      />

      <output className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </output>
      {firstTiles && settings && (
        <label className="first-tab" id={anchorOf.get('')}>
          <span className="tab-mark">Tab</span>
          <input
            className="heading-edit"
            aria-label="Name of the first tab"
            value={settings.firstTab ?? ''}
            maxLength={80}
            placeholder={FIRST_TAB}
            onChange={(event) =>
              setSettings({ ...settings, firstTab: event.target.value })
            }
          />
        </label>
      )}
      <div
        className={`grid-frame${dragging ? ' dragging' : ''}`}
        style={{ '--grid-step': `${gridSize.step}px` } as React.CSSProperties}
      >
        {editing && (
          <div className="grid-guides" aria-hidden="true">
            {Array.from({ length: 12 }, (_, at) => (
              <i key={at} />
            ))}
          </div>
        )}
        <div
          className="tile-grid dashboard-grid"
          {...(openTab
            ? {
                id: TAB_PANEL,
                role: 'tabpanel',
                'aria-labelledby': tabId(openTab.id),
              }
            : {})}
        >
          {drawn.map((widget, index) => {
            if (hidden(widget)) return null;
            const label =
              widget.kind === 'image'
                ? widget.options.alt || 'image'
                : widget.kind === 'text'
                  ? widget.options.textStyle
                    ? widget.text
                        .split('\n')[0]
                        .replace(/^#+\s*/, '')
                        .trim()
                        .slice(0, 60) || 'text tile'
                    : widget.text || 'heading'
                  : (widget.options.title ??
                    widget.visualization?.title ??
                    'chart');
            const toolbar = editing && draft && (
              <TileToolbar
                label={label}
                selected={selected === widget.id}
                onPointerStart={(event) => beginSpatialDrag(widget.id, event)}
                onPointerMove={updateSpatialDrag}
                onPointerEnd={finishSpatialDrag}
                onPointerCancel={endDrag}
                onMove={(direction, resize) =>
                  keyboardEdit(widget, direction, index, resize)
                }
                onCancelMove={cancelKeyboardEdit}
                onMoveEnd={endKeyboardEdit}
                onSettings={
                  widget.kind === 'visualization'
                    ? () => {
                        setSelected(widget.id);
                        setPanel('tile');
                      }
                    : undefined
                }
                onRemove={() => removeWidget(widget.id)}
                onDuplicate={() => duplicateWidget(widget)}
                onCopy={() => setCopiedWidget(widget)}
              />
            );
            const editClasses = editing
              ? ` editing${selected === widget.id ? ' selected' : ''}${dragging === widget.id ? ' is-dragged' : ''}${added === widget.id ? ' just-added' : ''}`
              : '';
            if (widget.kind === 'image') {
              const renderedHeight = gridTileHeight(
                widget.options.layout?.unit === 'cells' &&
                  widget.options.layout.rows
                  ? widget.options.layout.rows * gridSize.step - gridSize.gap
                  : widget.height,
                gridSize.gap,
                gridSize.step,
              );
              return (
                <ImageCell
                  key={widget.id}
                  widget={widget}
                  classes={editClasses}
                  toolbar={toolbar}
                  tileNodes={tileNodes}
                  rows={tileRows[widget.id]}
                  box={resolvedLayout.get(widget.id)}
                  editing={editing}
                  onWidget={updateWidget}
                  renderedHeight={renderedHeight}
                  gridSize={gridSize}
                  resizable={editing && Boolean(draft)}
                  onResize={(size) => resizeSpatial(widget, size)}
                />
              );
            }
            if (widget.kind === 'text' && widget.options.textStyle) {
              const renderedHeight = gridTileHeight(
                widget.options.layout?.unit === 'cells' &&
                  widget.options.layout.rows
                  ? widget.options.layout.rows * gridSize.step - gridSize.gap
                  : widget.height,
                gridSize.gap,
                gridSize.step,
              );
              return (
                <TextCell
                  key={widget.id}
                  widget={widget}
                  classes={editClasses}
                  toolbar={toolbar}
                  tileNodes={tileNodes}
                  rows={tileRows[widget.id]}
                  box={resolvedLayout.get(widget.id)}
                  editing={editing}
                  onWidget={updateWidget}
                  renderedHeight={renderedHeight}
                  gridSize={gridSize}
                  resizable={editing && Boolean(draft)}
                  onResize={(size) => resizeSpatial(widget, size)}
                  textStyle={widget.options.textStyle}
                />
              );
            }
            if (widget.kind === 'text') {
              return (
                <HeadingCell
                  key={widget.id}
                  anchor={openTab ? undefined : anchorOf.get(widget.id)}
                  widget={widget}
                  classes={editClasses}
                  toolbar={toolbar}
                  tileNodes={tileNodes}
                  rows={tileRows[widget.id]}
                  box={resolvedLayout.get(widget.id)}
                  onWidget={updateWidget}
                  editable={editing && Boolean(draft)}
                  tab={Boolean(openTab) || tabsInDraft}
                />
              );
            }
            const link = widget.options.link;
            const renderedHeight = gridTileHeight(
              widget.options.layout?.unit === 'cells' &&
                widget.options.layout.rows
                ? widget.options.layout.rows * gridSize.step - gridSize.gap
                : widget.height +
                    (widget.visualization?.type === 'number' ? 80 : 200),
              gridSize.gap,
              gridSize.step,
            );
            return (
              <div
                key={widget.id}
                data-widget={widget.id}
                {...(failedTiles.has(widget.id)
                  ? { tabIndex: -1, role: 'group', 'aria-label': label }
                  : {})}
                className={`dashboard-cell span-${widget.width}${renderedHeight < 180 ? ' is-compact' : ''}${widget.options.layout ? ' has-layout' : ''}${editClasses}`}
                ref={(node) => {
                  if (node) tileNodes.current.set(widget.id, node);
                  else tileNodes.current.delete(widget.id);
                }}
                style={
                  {
                    '--cell-height': `${widget.height}px`,
                    '--tile-height': `${renderedHeight}px`,
                    '--cell-rows': tileRows[widget.id],
                    '--layout-column':
                      (resolvedLayout.get(widget.id)?.column ?? 0) + 1,
                    '--layout-row':
                      (resolvedLayout.get(widget.id)?.row ?? 0) + 1,
                    '--layout-width':
                      resolvedLayout.get(widget.id)?.width ?? widget.width,
                  } as React.CSSProperties
                }
              >
                {toolbar}
                {editing && draft && (
                  <ResizeHandles
                    width={widget.width}
                    height={widget.height}
                    rows={Math.round(
                      (renderedHeight + gridSize.gap) / gridSize.step,
                    )}
                    gridStep={gridSize.step}
                    onResize={(size) => resizeSpatial(widget, size)}
                  />
                )}
                <VisualizationWidget
                  widget={widget}
                  payload={payloadOf(widget)}
                  waiting={waitingOf(widget)}
                  network={editing ? previewNetwork : network}
                  sources={
                    editing && allowedSources?.length
                      ? allowedSources.join(',')
                      : undefined
                  }
                  vars={vars}
                  expanded={expanded}
                  onExpand={setExpanded}
                  onLink={link && !editing ? followLink : undefined}
                  onEmbed={user && !editing ? setEmbedding : undefined}
                  onCode={editing ? undefined : setCoding}
                  busy={busyOf(widget)}
                />
              </div>
            );
          })}
          {editing && placement && (
            <div
              className="grid-drop-preview"
              aria-hidden="true"
              style={{
                left: placement.left,
                top: placement.previewRow,
                width: placement.pixelWidth,
                height: placement.height - placement.gap,
              }}
            />
          )}
          {editing && draft && (
            <div className="dashboard-cell span-4 add-tile-cell">
              <button
                type="button"
                className="add-tile"
                onClick={() => {
                  setPicking(true);
                  window.scrollTo({ top: 0, behavior: scrollBehavior() });
                }}
              >
                <LayoutGrid size={20} aria-hidden="true" />
                <strong>Add a chart</strong>
                <span>Any chart saved on a query</span>
              </button>
            </div>
          )}
        </div>
      </div>
      {!widgets.length && !editing && (
        <p className="studio-muted">
          {user ? 'Empty. Choose Edit to add charts.' : 'Nothing here yet.'}
        </p>
      )}

      {editing && settings && panel && (
        <EditDrawer
          panel={panel}
          settings={settings}
          onSettings={setSettings}
          selectedWidget={selectedWidget}
          slug={slug}
          networks={networks}
          onClose={() => {
            setPanel(null);
            setSelected(null);
          }}
          onWidget={updateWidget}
          onRemove={removeWidget}
          onArchive={() => void archive()}
        />
      )}
      {showingData && (
        <DataDialog slug={slug} onClose={() => setShowingData(false)} />
      )}
      {coding && (
        <CodeDialog
          title={coding.title}
          address={chartAddress(
            origin,
            coding.id,
            network,
            Object.fromEntries(coding.reads.map((name) => [name, vars[name]])),
            networkVar?.networks,
            several,
          )}
          isPrivate={coding.isPrivate}
          onClose={() => setCoding(null)}
        />
      )}
      {embedding && (
        <EmbedDialog
          slug={slug}
          chart={embedding}
          filters={dashboard.variables.flatMap((variable): EmbedFilter[] => {
            const value = vars[variable.name];
            return value && value !== variable.default
              ? [{ name: variable.name, label: variable.label, value }]
              : [];
          })}
          onClose={() => setEmbedding(null)}
        />
      )}
    </main>
    </SeveralVariables>
  );
}
