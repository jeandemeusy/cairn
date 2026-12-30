import type { Visualization } from './visualizations';

export type VariableType = 'range' | 'network' | 'text' | 'select';

export type Variable = {
  name: string;
  label: string;
  type: VariableType;
  default?: string;
  /** For `range` and `select`: the choices, e.g. 7d, 30d, 90d, all. */
  options?: string[];
  /** Display names for some options, e.g. 31d → "Last 30 days". */
  labels?: Record<string, string>;
  /**
   * For the data source variable: whether viewers may pick every source at
   * once, their rows stacked. Absent means yes; dashboards made before the
   * choice existed all offered it.
   */
  stack?: boolean;
  /** Bind a network variable to its default and hide its selector. */
  fixed?: boolean;
  /** Allowed data-source IDs; absent means every configured source. */
  networks?: string[];
  /** Show the variable label in the dashboard controls (default: true). */
  showLabel?: boolean;
  /** Leave the variable out of the dashboard controls; its value still applies. */
  hidden?: boolean;
  /**
   * For `text` and `select`: several values at once, with commas between them.
   * A chart then keeps the rows that match any.
   */
  multiple?: boolean;
  /** Normalize text selections, including URL and drill-down values. */
  lowercase?: boolean;
  /**
   * For `text`: suggest values from a column of a query's stored result.
   * Typing any other value stays possible.
   */
  source?: VariableSource;
};

/** Where a text variable's suggestions come from. */
export type VariableSource = {
  /** Slug of the query whose stored result is read. */
  query: string;
  /** The column holding the values. */
  value: string;
  /** The column holding a name to show beside each value. */
  label?: string;
};

export type WidgetOptions = {
  layout?: { column: number; row: number; unit?: 'cells'; rows?: number };
  textStyle?: 'plain' | 'card';
  title?: string;
  /**
   * Clicking a row or bar sets `var` to that row's `column`, on this dashboard
   * or — with `dashboard` — on another one.
   */
  link?: { column: string; var: string; dashboard?: string };
  /** Shown only while this variable has a value. */
  requires?: string;
  /** The caption under a section heading or text block. */
  note?: string;
  /** An image tile: what the picture shows, for readers who cannot see it. */
  alt?: string;
  /** An image tile: whole picture inside the tile, or fill the tile and crop. */
  fit?: 'contain' | 'cover';
};

export type Widget = {
  id: string;
  kind: 'visualization' | 'text' | 'image';
  visualization: Visualization | null;
  /** The text of a text tile; the id of the picture of an image tile. */
  text: string;
  /** Columns of the 12-column grid, 1 to 12. */
  width: number;
  height: number;
  options: WidgetOptions;
};

export type Dashboard = {
  id: string;
  slug: string;
  title: string;
  description: string;
  visibility: 'private' | 'unlisted' | 'public';
  variables: Variable[];
  /**
   * Read in tabs, one per heading: the name of the tab above the first one.
   * `null` for one page.
   */
  firstTab: string | null;
  /** How often all it shows is refreshed; `null` leaves that to each query. */
  refreshSeconds: number | null;
  createdBy: string | null;
  updatedAt: string;
  archivedAt: string | null;
  widgets: Widget[];
};
