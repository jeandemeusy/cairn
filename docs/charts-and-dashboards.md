# Charts and dashboards

How a stored result becomes a chart, how charts are arranged on a dashboard, and how variables work.

One query, one stored result, any number of charts. A chart never reads the data source:
it shapes the stored rows, the server turns that into one SQL statement over
the result table, and the chart type draws what comes out.

Each chart is a tab of its query. The chart sits on top, full width, redrawn
as you change things, with the rows behind it a click away; under it, one panel
of settings, in tabs (a chart type shows the ones it has a use for):

- **Data** — what the chart shows (below);
- **Display** — stacking (none, stacked, or to 100%), values on the chart, lines
  drawn as steps, a cumulative total (below), the total in the tooltip, the
  legend and its position, and *keep series colours stable*: colour each series
  by its name rather than its position, so a category keeps its colour across
  charts and as others come and go;
- **Axes** — for x, a title, points spaced to scale, reversed order, and a range
  selector under the chart to zoom into part of it; for the values, a title, a
  range, the number format, whether to start at zero, and a logarithmic scale.
  The right axis shows once a series is on it, and can align its zero with the
  left one (each axis keeps its own scale, and their grid lines meet);
- **Columns** (a table, one that groups its rows too) — one row per column: drag it to reorder, give it a
  header, a display format, an alignment, a width or a link, or hide it. A
  numeric column not shown as text can also be coloured by sign (positive
  green, negative red, zero unchanged) and draw a bar beside each number,
  scaled to the largest absolute value in all loaded rows. In a config these
  are `signColor` and `bar` under `options.tableColumns`. A bar can also be
  split into up to six other numeric columns, hidden ones included: `parts`, a
  list of column names beside `bar`. It is then drawn as one coloured segment
  per part, with a legend above the table, and scaled to the largest total of
  parts in all loaded rows. Negative, empty, infinite and non-numeric values
  draw nothing, and a part the data no longer has is ignored (with none left,
  the bar is the plain one). Hover, focus or tap a bar to read each part's
  value;
- **Series** — one row per series as drawn: pick its colour (the style's
  swatches or any colour), rename it, draw it as columns, a line or an area
  whatever the chart type (a line over bars), put it on the right axis, dash it
  (a line), hide it, or drag it to reorder. Lines are told apart by colour only,
  unless dashed. *Restore colours* drops the picked ones. All of it is
  saved by series name, so it follows a series however the data changes.

*Add cumulative total* draws the running total as a line on the right axis,
without touching the query: one line for a chart split into series, one per
column otherwise. It adds up the points the chart shows, so it starts from zero
at the beginning of the dashboard's range, and it includes hidden series: hide
the bars to keep the total alone. It has its own row in the series table, and
is off while the chart is stacked to 100%. It suits counts and sums; averages
and distinct counts do not add up.

On a dashboard, clicking a legend entry hides that series for the moment, and
*All* toggles them together. A share chart's labels are its series: they take
the same names, colours and hiding.

**New chart** offers starting points built from the query's own columns —
trend over time, single number, top 10, breakdown over time, hour × weekday,
table of rows, a donut of a category, and *columns and a line* (a count as
columns, a sum or distinct count as a line on the right axis). What a chart
shows is described in one of two ways:

- **Simple**, as a sentence: *show* a count, sum, average or distinct count,
  *over* a column (a time column by hour, day, week, month, or hour, day
  or week depending on the range), *split* into series by another, for the *rows*
  within the dashboard's range (or a fixed window) and matching some filters —
  against a value, with the column's common values offered, or a dashboard
  variable. *More* adds a trailing window (distinct users over the last 30
  days, every day), top N, share of the total, a rank, filters on the results,
  order and a limit. The axes follow from what you chose
  ([`lib/viz/builder.ts`](../lib/viz/builder.ts) compiles it to steps).
- **Advanced**, SQL over the stored result, for what the simple form cannot
  say. It keeps the simple form's filters and window, which narrow the rows
  first, and a simple chart turns into its SQL in one click (one way: the
  simple form cannot read SQL back).

While editing, a filter on an unset dashboard variable is previewed with the
column's most common value, so the chart draws at once.

A date or a time can be shown as a day, a day and time (with seconds or not), a
time, a month or ISO (`2026-12-08 14:57:38`), always in UTC on a 24-hour clock.
Choose it per column of a table, for a number tile that shows a time, or under
*Axes* for the X axis, where it also sets the tooltip. In a config these are
`date`, `datetime`, `seconds`, `time`, `month` and `iso`, in `options.formats`
by column name (`options.format` for a number tile).

The simple form compiles to **steps**, which is also what the API and bundles
accept in `config.steps`. A chart saved as steps opens in the simple form when
that says exactly the same, else as SQL that returns the same rows
([`lib/viz/to-sql.ts`](../lib/viz/to-sql.ts)); it keeps running as its steps
until its SQL or its rows are changed. The few steps with no equal in SQL (a
dashboard range on a time column after a limit, say) are left as saved, and the
editor says why.

| Step | Does |
|---|---|
| Filter | `=`, `!=`, `<`…, `contains`, `in`, null checks; against a value or a dashboard variable, optionally skipped while the variable is unset. |
| Range | Keeps the trailing `7d`, `30d`, `12h`, `6m`… of a time column, or the last `500000` of a number column such as a block, named by a variable (default `range`) or fixed in the step. A time window counts back from the newest row or from now; a number window from its newest value, or from a column holding where it ends (`head_block`). `all` keeps everything. A time window can also be absolute: `2026-01-31..2026-02-15` (both UTC days, the end day included) or `2026-01-31..` (since that day, up to today); invalid dates, a start after the end and future days are rejected. |
| Bucket | A time to its hour, day, week or month, or to hour-of-day and day-of-week; or *hour, day or week, by range* — hourly up to 2 days (a date column stays daily), daily up to 62 days, weekly beyond. A number into bins of a fixed width, or about forty round-width bins (1, 2 or 5 × 10ⁿ) over the window, each named by its start. |
| Compute | `+ − × ÷` between columns or with a number; days or months between two dates. |
| Window | `min`, `max`, `sum`, `count`, `first_value`, `row_number`, `rank` over partitions, as a new column — first-seen months for cohorts, say. |
| Group and aggregate | `count`, `count distinct` (of one column or a combination), `sum`, `avg`, `min`, `max`. |
| Rolling window | The same measures over the trailing N days at every date, optionally filling dates with no rows — distinct users over a week, every day. |
| Top N + others | Keeps the N largest categories and folds the rest into one. |
| Sort, Limit | |

Every column a step names is checked against what the previous step produced,
so a broken step says which column is missing and which exist. Values are
bound, never pasted into the SQL. Charts are cached for a minute, keyed by the
result tables they read, so a refresh shows straight away.

Chart types: number, line, area, bar (stacked or not, split by a column),
share, pie (or a donut with the total in its middle; past ten slices the rest
fold into one), heatmap (hour × weekday fills every slot), cohort grid, Sankey, and table. They
draw with the dashboard's own tiles and palettes, in both visual styles. A
tile names the chart and, muted beside it, the query it comes from; a number
sizes itself to the tile; and its footer says how fresh the stored result is
(green, amber when its query changed since, red when the last run failed),
with a **⋯** menu to open the query, download (the image, or the data), or
enlarge it.

A **Sankey** shows how much goes from each name to each other name: a *from*, a
*to* and a value column. A name that both receives and sends stands in the middle,
so `client → relay` and `relay → exit` read as one path. When names send to each
other (channels open both ways, say), senders are on the left and receivers on the
right. Two more columns, a *from group* and a *to group*, can say what each name is,
a client or a relay say. Bands then take the colour of the group they come from.
Groups that each send to the next one only are drawn as columns. Any others, clients
that pay relays and exits while exits pay relays, are drawn as a shape with one side
for each group: a triangle for three, up to six sides, all
equally long. The smallest names of a full column are drawn together as *n others*, and
values of zero or less are left out.

Changing a variable switches its control at once and changes the address
without reloading the page. Each chart that reads the variable says
*Updating…* (fading a little) until its new data arrives; the others are left
alone, and only charts whose data changed are redrawn. The page also asks
`/api/v1/dashboards/<slug>/status` every 20 seconds (every 3 while something
runs) which of its queries are running: their charts say *Running…*, and
redraw on their own when the run finishes.

Advanced charts are SQL over `{{result}}`, the rows the filters and the window
leave, so the SQL follows the dashboard's range without spelling it out.
`{{name}}` is a dashboard variable, bound as text. A time range variable also
has parts: `{{range.unit}}` is `'hour'` up to 2 days, `'day'` up to 62 and `'week'` beyond, as in
`date_trunc({{range.unit}}, time)`; `{{range.first_day}}` and
`{{range.last_day}}` are its first and last days, as dates, infinite where the
range is open; `{{range.start}}` and `{{range.end}}` are the times it starts and
ends, as in `time >= {{range.start}} AND time < {{range.end}}`. The start is
`-infinity` for `all`, and the end is never later than now. It runs read-only, in
ten seconds at most, on a connection of its own: `APP_CHARTS_DATABASE_URL`,
which logs in to the app database as a role that holds **nothing**. For each
run the app issues a ticket for the stored tables behind `{{result}}`, and the
role's one right — calling `chart_access.result_rows`, which the app grants it —
turns that ticket into rows. So a chart reads its own query's result and
nothing else: not another query's result, not the users or sessions. Without
the variable, or while the role could do more than that, SQL charts are refused
with the reason. Step charts read through the same ticket on the same role
whenever `APP_CHARTS_DATABASE_URL` is set, so they are refused with the same
reason while the role is unsafe. Only a deployment that sets no charts role
runs step charts on the app's own connection, with the app's rights; set the
variable to avoid that.

A misconfigured `APP_CHARTS_DATABASE_URL` (unreachable, or a role that can do more
than log in) therefore takes all charts down with a 503, not only SQL charts.
Viewers see a generic failure; editors see the reason, and the server log has it.

```sql
-- as a superuser, once
CREATE ROLE cairn_charts LOGIN NOINHERIT PASSWORD '…' CONNECTION LIMIT 8;
ALTER ROLE cairn_charts SET statement_timeout = '15s';
```

Give it nothing else: no membership in any role, no grant on any table. It
must not be the app's own role. `npm run dev:db` creates it.

A **number** chart draws its unit smaller beside the figure: the `%` of the
percent format, the `KB`, `MB` or `GB` of the gigabytes one, and the chart's own
**Unit** text (`options.unit`, up to 24 characters, such as `wxHOPR`). A custom
unit follows the format's one, so a percent with the unit `APY` reads
`12.3% APY`. A missing value and a date have no unit.

**Compare with** (`options.compare`) writes how a number moved under it:

- **The previous period** runs the chart again over the window just before its
  range: as long, and ending where the range starts. A total is compared with
  the total before, and a latest balance with the balance at the end of that
  window. The chart needs exactly one *Range* step; SQL that reads
  `{{range.start}}` or `now()` itself cannot be moved back, and compares with a
  column. A range that ends today counts the unfinished day against a whole one.
- **A column** of the same row, for SQL that works the earlier value out itself,
  with the words to show after "vs".

The change is a percentage, or points when the number is itself a percentage. It
has no colour until **Good news** says which way is good. Where there is no
percentage to give — a range of all time, a previous value of 0, stored rows that
do not reach back over the previous period — the tile says so instead.

A long dashboard can be read in **tabs** instead of as one page (**Edit →
Settings → Sections**). Each heading then starts a tab, and the tiles above the
first heading get one of their own, *Overview* unless renamed. Tabs share the
dashboard's filters; the open one is in the address (`#nodes`) and only its
tiles are drawn, though the data of all of them is read at once. A tab with a
failed tile has a red dot. The editor keeps showing the whole dashboard as one
page, so a tile is moved to another tab by dragging it under its heading. A
heading cannot be used inside a tab: use a text tile there. In the API and in
bundles this is `firstTab`, the first tab's name; `null` or absent means one page.

A dashboard can have a **schedule** of its own (**Edit → Settings → Refresh everything**,
`refreshSeconds` on the dashboard). Every query it shows is then rerun at least
that often on the sources it offers, along with the stored fragments those read,
whether or not the query has a schedule. A query keeps its own schedule, and the
shorter interval wins. Refreshing a stored fragment makes every query over it due,
also those of other dashboards.

A **dashboard** is a grid of charts and headings, in order, each 1 to 12 columns
wide. **Edit** turns the page into its own editor:

- undo and redo changes to the current draft, and duplicate a tile from its
  toolbar; the history is cleared when editing ends;
- a bar floats at the top with *Add chart* (any chart saved on a query, found
  as you type), *Heading*, *Variables*, *Settings* (visibility, archive), and
  *Cancel* / *Save*, with a dot that turns amber once something changed;
- the title, description and headings are edited where they are shown;
- hovering a tile shows its tools: a grip to drag it elsewhere (a bar shows
  where it will land; with the grip focused, the arrow keys move it), its
  settings — title, note, what a click sets, when it shows — in a drawer on
  the right, and remove;
- drag a tile's bottom-right corner to resize it (or its right or bottom edge
  for one direction): the width snaps to twelfths of the grid, whose columns
  show faintly while editing, and the height to 40px steps, from 80 to 1200;
  the tile redraws as you drag, and the arrow keys do the same on a focused
  grip. Its **variables** are what viewers change: a time range, a data source, or a
text variable such as a selected client. A chart reads them through its steps,
and a widget can be linked so that clicking a row or bar sets a variable here or
on another dashboard, and can be shown only while a variable is set — which is
how a drill-down works. Variables travel in the address
(`/dashboards/usage?range=7d&client=0x…`), so any view can be linked to. A range variable also offers a **Custom** choice with a start and an optional end date (UTC; no end means until today), written in the address as `range=2026-01-31..2026-02-15` or `range=2026-01-31..`. The address also takes a trailing window the variable does not list, such as `range=2d`.
A text or select variable can take **several values at once** (`"multiple": true`):
viewers pick or paste as many as they like, up to 50, and they travel with commas
between them (`client=0x…,0x…`). A chart's filter step on it then keeps the rows
that match any of them, whether it says *is* or *is one of*, and *is not* leaves
them all out. SQL gets the list as one text, to be split:
`WHERE client = ANY (string_to_array({{client}}, ','))`. A value cannot itself hold
a comma.
Editors can save named views of the current variables for dashboard readers.
Tile settings let them choose a destination dashboard and one of its variables
for a row or bar click. Click a number or select **Why this value?** from a
tile's menu to inspect its query, selected variables, source freshness, chart
steps and transformed result. For supported number tiles, **Show input rows**
also displays up to 100 stored query rows entering the calculation, after its
row-level filters and calculations. This reads the stored result, not the live
source. Grouped calculations, custom SQL and other cases that cannot be
traced reliably are identified as such; the complete stored query result can
be opened where permissions allow.

The line beside the variables says how old the oldest result is, and how many
tiles failed or are stale. **N failed** is a button: it goes to the first failed
tile in the order the page shows them, then to the next on each press.

**Views.** The list of dashboards tells editors how many times each was opened in
the last 30 days. A browser counts once per half hour. Cairn keeps a number per
dashboard and day and nothing about who looked: no account, no address.

Home shows a visitor who has no favorites and nothing recently viewed the first
chart tiles of the most recently updated dashboard they may read, on its default
variables (the next ones are tried, up to three, when it has no chart to draw);
signed out, only a public dashboard is chosen. Editors also see
**Needs attention** there when queries keep failing or stored results are stale.
Without any dashboard to read, Home offers editors the ways to a first one, and
tells others why there is nothing to see.

A tile's note is behind its title, so it takes no room from the data: point at
the title, or focus or tap the ⓘ beside it. An enlarged tile writes it out, and
so does the image of a number.

Dashboards are private, unlisted or public, like queries. Every chart's title
(and *Open the query* in its menu) opens the query it is drawn from, on that
chart's tab — `/queries/<slug>?tab=charts&chart=<id>` — so any figure can be
traced to its SQL; charts on a private query only link for editors.
