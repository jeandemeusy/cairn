/**
 * What the server offers: one tool per read of the API. Every handler
 * calls `client.get` and nothing else, so none can change anything.
 */
import { ApiError } from './api.ts';
import { ArgumentError, type Tool } from './protocol.ts';

type Args = Record<string, unknown>;
type Obj = Record<string, unknown>;

const SLUG_SCHEMA = { type: 'string', description: 'The slug, as shown in the item\'s URL.' };
const NETWORK_SCHEMA = {
  type: 'string',
  description: 'A data source id from list_sources, or "all" (the default) for every source stacked.',
};
const VARIABLES_SCHEMA = {
  type: 'object',
  additionalProperties: { type: 'string' },
  description: 'Dashboard filters by name, for example {"range": "7d"}, or a UTC date range such as {"range": "2026-01-31..2026-02-15"} or {"range": "2026-01-31.."} (since, to today). The names are in get_dashboard.',
};

function text(args: Args, key: string, required = false): string | undefined {
  const value = args[key];
  if (value === undefined || value === null || value === '') {
    if (required) throw new ArgumentError(`"${key}" is required`);
    return undefined;
  }
  if (typeof value !== 'string') throw new ArgumentError(`"${key}" must be a string`);
  return value;
}

function whole(args: Args, key: string, fallback: number, max: number): number {
  const value = args[key];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new ArgumentError(`"${key}" must be a whole number, 0 or more`);
  }
  return Math.min(value, max);
}

function variables(args: Args): Record<string, string> {
  const value = args.variables;
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new ArgumentError('"variables" must be an object of names to values');
  }
  const out: Record<string, string> = {};
  for (const [name, item] of Object.entries(value)) {
    if (typeof item !== 'string' && typeof item !== 'number') {
      throw new ArgumentError(`variable "${name}" must be a string`);
    }
    out[name] = String(item);
  }
  return out;
}

const prefixed = (prefix: string, values: Record<string, string>) =>
  Object.fromEntries(Object.entries(values).map(([name, value]) => [`${prefix}${name}`, value]));

const segment = (value: string) => encodeURIComponent(value);

function matches(search: string | undefined, ...fields: unknown[]): boolean {
  if (!search) return true;
  const needle = search.toLowerCase();
  return fields.some((field) => typeof field === 'string' && field.toLowerCase().includes(needle));
}

function pick(source: unknown, keys: string[]): Obj {
  const out: Obj = {};
  if (source && typeof source === 'object') {
    for (const key of keys) {
      const value = (source as Obj)[key];
      if (value !== undefined) out[key] = value;
    }
  }
  return out;
}

function list(body: unknown, key: string): Obj[] {
  const items = (body as Obj | null)?.[key];
  return Array.isArray(items) ? (items as Obj[]) : [];
}

/** The data with at most `limit` rows, saying how many there were. */
function trim(data: unknown, limit: number): unknown {
  if (!data || typeof data !== 'object' || !Array.isArray((data as Obj).rows)) return data;
  const rows = (data as Obj).rows as unknown[];
  return {
    ...(data as Obj),
    rows: rows.slice(0, limit),
    rowsReturned: Math.min(rows.length, limit),
    rowsTotal: rows.length,
  };
}

const ROWS_SCHEMA = {
  type: 'integer',
  minimum: 0,
  description: 'Most rows to return per result. Default 100.',
};

export const tools: Tool[] = [
  {
    name: 'list_sources',
    description: 'The data sources (networks) Cairn reads from, with the ids other tools take as "network".',
    inputSchema: { type: 'object', properties: {} },
    async run(_args, client) {
      return list(await client.get('/networks'), 'networks');
    },
  },
  {
    name: 'list_queries',
    description:
      'The readable queries: slug, title, description, kind (query or fragment), how often it refreshes and when it last changed. Optionally filtered by text.',
    inputSchema: {
      type: 'object',
      properties: { search: { type: 'string', description: 'Keep queries whose slug, title or description contains this.' } },
    },
    async run(args, client) {
      const search = text(args, 'search');
      return list(await client.get('/queries'), 'queries')
        .filter((query) => matches(search, query.slug, query.title, query.description))
        .map((query) =>
          pick(query, ['slug', 'title', 'description', 'kind', 'visibility', 'refreshSeconds', 'version', 'updatedAt']),
        );
    },
  },
  {
    name: 'get_query',
    description:
      'One query: its metadata and the SQL of its current version, which is how a number was produced.',
    inputSchema: { type: 'object', properties: { slug: SLUG_SCHEMA }, required: ['slug'] },
    async run(args, client) {
      const slug = text(args, 'slug', true)!;
      const { query } = (await client.get(`/queries/${segment(slug)}`)) as { query: Obj };
      const current = (query.current ?? null) as Obj | null;
      return {
        ...pick(query, [
          'slug', 'title', 'description', 'kind', 'visibility', 'networks',
          'refreshSeconds', 'createdBy', 'updatedAt',
        ]),
        version: current?.version ?? null,
        sql: current?.sql ?? null,
      };
    },
  },
  {
    name: 'get_query_result',
    description:
      'The stored result of a query: its columns and rows, with how fresh each source\'s result is. Never runs the query.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: SLUG_SCHEMA,
        network: NETWORK_SCHEMA,
        limit: ROWS_SCHEMA,
        offset: { type: 'integer', minimum: 0, description: 'Rows to skip, for the next page.' },
      },
      required: ['slug'],
    },
    async run(args, client) {
      const slug = text(args, 'slug', true)!;
      const limit = whole(args, 'limit', 100, 1000);
      return client.get(`/queries/${segment(slug)}/results`, {
        network: text(args, 'network'),
        limit,
        offset: whole(args, 'offset', 0, 1_000_000),
      });
    },
  },
  {
    name: 'list_charts',
    description: 'The charts of readable queries: id, title, type and the slug of the query each reads. Optionally filtered by text.',
    inputSchema: {
      type: 'object',
      properties: { search: { type: 'string', description: 'Keep charts whose title or query slug contains this.' } },
    },
    async run(args, client) {
      const search = text(args, 'search');
      return list(await client.get('/visualizations'), 'visualizations')
        .filter((chart) => matches(search, chart.title, chart.query, chart.description))
        .map((chart) => pick(chart, ['id', 'title', 'description', 'type', 'query', 'queryTitle', 'updatedAt']));
    },
  },
  {
    name: 'get_chart',
    description:
      'One chart: its definition and the SQL of the query it reads, so a figure can be traced to where it came from. The SQL is null when the query is not readable.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The chart id from list_charts or get_dashboard.' } },
      required: ['id'],
    },
    async run(args, client) {
      const id = text(args, 'id', true)!;
      const body = (await client.get(`/visualizations/${segment(id)}`)) as Obj;
      const chart = ((body.visualization as Obj | undefined) ?? body) as Obj;
      let sql: unknown = null;
      let note: string | undefined;
      const slug = typeof chart.query === 'string' ? chart.query : '';
      if (slug) {
        try {
          const { query } = (await client.get(`/queries/${segment(slug)}`)) as { query: Obj };
          const current = (query.current ?? null) as Obj | null;
          sql = current ? { query: slug, version: current.version, sql: current.sql } : null;
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          note = `The SQL of "${slug}" is not readable here: ${error.message}`;
        }
      }
      return {
        chart: pick(chart, ['id', 'title', 'description', 'type', 'query', 'config', 'updatedAt']),
        sql,
        ...(note ? { note } : {}),
      };
    },
  },
  {
    name: 'get_chart_data',
    description:
      'The rows a chart draws, from stored results, for example the latest value of a number chart.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The chart id.' },
        network: NETWORK_SCHEMA,
        variables: VARIABLES_SCHEMA,
        limit: ROWS_SCHEMA,
      },
      required: ['id'],
    },
    async run(args, client) {
      const id = text(args, 'id', true)!;
      const data = await client.get(`/visualizations/${segment(id)}/data`, {
        network: text(args, 'network'),
        ...prefixed('v.', variables(args)),
      });
      return trim(data, whole(args, 'limit', 100, 1000));
    },
  },
  {
    name: 'list_dashboards',
    description: 'The readable dashboards: slug, title, description and how many charts each has. Optionally filtered by text.',
    inputSchema: {
      type: 'object',
      properties: { search: { type: 'string', description: 'Keep dashboards whose slug, title or description contains this.' } },
    },
    async run(args, client) {
      const search = text(args, 'search');
      return list(await client.get('/dashboards'), 'dashboards')
        .filter((dashboard) => matches(search, dashboard.slug, dashboard.title, dashboard.description))
        .map((dashboard) => pick(dashboard, ['slug', 'title', 'description', 'charts', 'updatedAt']));
    },
  },
  {
    name: 'get_dashboard',
    description:
      'One dashboard: its filters (names, choices, defaults) and its widgets, each with the chart id and query slug behind it.',
    inputSchema: { type: 'object', properties: { slug: SLUG_SCHEMA }, required: ['slug'] },
    async run(args, client) {
      const slug = text(args, 'slug', true)!;
      const { dashboard } = (await client.get(`/dashboards/${segment(slug)}`)) as { dashboard: Obj };
      const widgets = Array.isArray(dashboard.widgets) ? (dashboard.widgets as Obj[]) : [];
      return {
        ...pick(dashboard, ['slug', 'title', 'description', 'variables', 'updatedAt']),
        widgets: widgets.map((widget) => {
          const chart = (widget.visualization ?? null) as Obj | null;
          return chart
            ? { kind: 'chart', widget: widget.id, chart: chart.id, title: chart.title, type: chart.type, query: chart.query || null }
            : { kind: widget.kind, widget: widget.id, text: typeof widget.text === 'string' ? widget.text.slice(0, 200) : undefined };
        }),
      };
    },
  },
  {
    name: 'get_dashboard_data',
    description:
      'What every chart of a dashboard shows right now, in one call, optionally under filters such as {"range": "7d"}.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: SLUG_SCHEMA,
        variables: VARIABLES_SCHEMA,
        limit: { ...ROWS_SCHEMA, description: 'Most rows per chart. Default 10.' },
      },
      required: ['slug'],
    },
    async run(args, client) {
      const slug = text(args, 'slug', true)!;
      const limit = whole(args, 'limit', 10, 1000);
      const [data, shape] = await Promise.all([
        client.get(`/dashboards/${segment(slug)}/data`, prefixed('v.', variables(args))) as Promise<Obj>,
        client.get(`/dashboards/${segment(slug)}`) as Promise<{ dashboard: Obj }>,
      ]);
      const titles = new Map<unknown, unknown>();
      for (const widget of (shape.dashboard.widgets as Obj[] | undefined) ?? []) {
        const chart = widget.visualization as Obj | undefined;
        if (chart) titles.set(widget.id, chart.title);
      }
      return {
        vars: data.vars,
        widgets: ((data.widgets as Obj[] | undefined) ?? []).map((widget) => ({
          widget: widget.id,
          title: titles.get(widget.id) ?? null,
          state: widget.state,
          ...(widget.state === 'ok' ? { data: trim(widget.data, limit) } : pick(widget, ['error'])),
        })),
      };
    },
  },
  {
    name: 'get_lineage',
    description:
      'What reads what: tables, fragments, queries, charts and dashboards, as nodes and edges (an edge from A to B means B reads A). With "focus", only that node and everything it depends on or feeds.',
    inputSchema: {
      type: 'object',
      properties: {
        focus: {
          type: 'string',
          description: 'A node id such as "query:relay-options", "chart:<id>" or "dashboard:gnosis-vpn".',
        },
      },
    },
    async run(args, client) {
      const focus = text(args, 'focus');
      const graph = (await client.get('/lineage')) as { nodes?: Obj[]; edges?: { from: string; to: string }[] };
      const nodes = graph.nodes ?? [];
      const edges = graph.edges ?? [];
      let keep: Set<string> | null = null;
      if (focus) {
        if (!nodes.some((node) => node.id === focus)) {
          throw new ArgumentError(`No node "${focus}" is visible. Node ids look like query:<slug>, chart:<id>, dashboard:<slug>.`);
        }
        keep = new Set([focus]);
        for (const direction of ['up', 'down'] as const) {
          const queue = [focus];
          while (queue.length) {
            const at = queue.pop()!;
            for (const edge of edges) {
              const [from, to] = direction === 'up' ? [edge.to, edge.from] : [edge.from, edge.to];
              if (from === at && !keep.has(to)) {
                keep.add(to);
                queue.push(to);
              }
            }
          }
        }
      }
      const inside = (id: string) => !keep || keep.has(id);
      return {
        nodes: nodes.filter((node) => inside(String(node.id))).map((node) => pick(node, ['id', 'kind', 'label', 'detail'])),
        edges: edges.filter((edge) => inside(edge.from) && inside(edge.to)),
      };
    },
  },
];
