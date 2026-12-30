import type { WidgetOptions } from './dashboard-types';

/** The name given to the tab above the first heading, until it is changed. */
export const FIRST_TAB = 'Overview';

type Placed = { id: string; kind: string; text: string; options: WidgetOptions };

export type DashboardTab<W> = {
  title: string;
  /** The heading that starts it; none for the tab above the first heading. */
  heading: W | null;
  /** Its other widgets, as they read: down the page, then left to right. */
  widgets: W[];
};

/** A section heading, unlike a text tile, has no appearance of its own. */
export const isHeading = (widget: Placed): boolean =>
  widget.kind === 'text' && !widget.options.textStyle;

/**
 * A dashboard's widgets cut into tabs, one per heading.
 *
 * What a tab holds follows from where the widgets are placed, not from the
 * order they are stored in, which moving a tile leaves as it was. A widget that
 * was never placed is drawn after those that were. `step` is the height of a
 * grid cell, for positions saved in pixels before cells existed.
 */
export function dashboardTabs<W extends Placed>(
  widgets: W[],
  firstTab: string,
  step = 1,
): Array<DashboardTab<W>> {
  const row = ({ options: { layout } }: W) =>
    !layout
      ? Number.POSITIVE_INFINITY
      : layout.unit === 'cells'
        ? layout.row * step
        : layout.row;
  const ordered = widgets
    .map((widget, at) => ({ widget, at, row: row(widget) }))
    .sort((a, b) =>
      a.row !== b.row
        ? a.row - b.row
        : // A heading is lower than a cell, so the tiles right under it can be
          // saved on its own row.
          a.row !== Number.POSITIVE_INFINITY &&
            isHeading(a.widget) !== isHeading(b.widget)
          ? Number(isHeading(b.widget)) - Number(isHeading(a.widget))
          : (a.widget.options.layout?.column ?? 0) -
              (b.widget.options.layout?.column ?? 0) || a.at - b.at,
    );
  const tabs: Array<DashboardTab<W>> = [
    { title: firstTab, heading: null, widgets: [] },
  ];
  for (const { widget } of ordered)
    if (isHeading(widget))
      tabs.push({ title: widget.text, heading: widget, widgets: [] });
    else tabs.at(-1)!.widgets.push(widget);
  return tabs[0].widgets.length || tabs.length === 1 ? tabs : tabs.slice(1);
}
