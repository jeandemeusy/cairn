# Configuration

What a deployment sets: data sources, the app database, run limits. Who may sign in and how the server defends itself is in [Security](./security.md).

Data sources are configured in the deployment, not in the app.

```dotenv
DATA_SOURCES='[
  {"id":"prod","label":"Production","databaseUrl":"postgresql://reader:…@db:5432/app"},
  {"id":"staging","label":"Staging","databaseUrl":"postgresql://reader:…@staging-db:5432/app",
   "queryDatabaseUrl":"postgresql://reader:…@staging-replica:5432/app"}
]'
APP_DATABASE_URL=postgresql://cairn:…@app-db:5432/cairn
APP_CHARTS_DATABASE_URL=postgresql://cairn_charts:…@app-db:5432/cairn
APP_FRAGMENTS_DATABASE_URL=postgresql://cairn_fragments:…@app-db:5432/cairn
CAIRN_SUPER_ADMIN_PASSWORD_HASH=scrypt:15:8:1:…
```

- `CAIRN_SUPER_ADMIN_PASSWORD_HASH` is the hash of the super admin's password
  (`npm run hash-password`). Its former name, `CAIRN_EDITOR_PASSWORD_HASH`, is
  read only while the new variable is absent; when the new one is present, even
  empty, the old one is ignored, and Cairn warns if they differ. Remove the old
  variable when you rename it, and unset both to disable the account.
- `id` is lowercase letters, digits and dashes, unique; `label` is what the
  pickers show.
- `databaseUrl` is a PostgreSQL connection string, for a **read-only** role
  ([Security](./security.md#read-only-three-times-over)). `queryDatabaseUrl`, optional, is where saved queries actually run —
  a read replica, say.
- A lone `DATABASE_URL` (and `QUERY_DATABASE_URL`) still works, as one source.
  `NETWORKS`, this variable's former name, is read as `DATA_SOURCES`.
- A malformed `DATA_SOURCES` is reported rather than ignored: a silent fallback
  would hide a deployment mistake behind empty dashboards.

`APP_DATABASE_URL` is Cairn's own database, separate from every data source.
The app migrates it itself on start (`db/migrations`). Without it, there is
nothing to save queries in and the studio says so. Connect with a role that
owns this database and nothing more — **never a superuser**, in any
environment: hand-written chart SQL runs inside this database, so whatever
the role may do on the server, a chart may try.

`APP_FRAGMENTS_DATABASE_URL`, optional, is the login stored fragments are read
through (see *Stored fragments* in [Writing queries](./queries.md)): a role of its own in the app database,
`CREATE ROLE cairn_fragments LOGIN NOINHERIT PASSWORD '…'` with nothing
granted. The app grants it `SELECT` on each stored fragment's table and
nothing else, and refuses to use it while it could read or write anything
more, or if it is the app's own role. Without the variable no fragment is
stored and every query runs as it always did.

## Run limits

| Variable | Default | |
|---|---|---|
| `CAIRN_QUERY_TIMEOUT_MS` | `30000` | Time limit of a preview (an unsaved run). |
| `CAIRN_MATERIALIZE_TIMEOUT_MS` | `120000` | Time limit of a stored run, by hand or scheduled. |
| `CAIRN_QUERY_TIMEOUT_MAX_MS` | `600000` | Ceiling on any query's own time limit. |
| `CAIRN_RESULT_ROW_LIMIT` | `5000000` | Most rows a stored result keeps; past it the result is marked cut. |
| `CAIRN_RESULT_MAX_BYTES` | `268435456` (256 MiB) | Most a run that returns its rows (a preview, an API run) may read from the data source, counted per batch as the rows arrive; past it the run is aborted with `413`. A value that is not a positive integer is refused. |
| `CAIRN_STORED_RESULT_MAX_BYTES` | `2147483648` (2 GiB) | The same for a run that is stored; past it the run fails and nothing is kept. |
| `CAIRN_CHART_MAX_BYTES` | `33554432` (32 MiB) | The same for the rows one chart's SQL returns; past it the chart fails with `413`. |
| `CAIRN_SCHEDULER_CONCURRENCY` | `2` | Scheduled refreshes running at once, across every data source. |
| `CAIRN_FRAGMENT_REORG_BLOCKS` | `1000` | Blocks below the highest one stored that an incremental fragment refresh reads again. |
| `CAIRN_FRAGMENT_REBUILD_SECONDS` | `86400` | Longest a stored fragment is refreshed incrementally before it is rebuilt in full. |
| `CAIRN_CHART_CONCURRENCY` | `4` | Charts computed at once on a replica; more wait. |
| `CAIRN_CHART_QUEUE` | `32` | Charts waiting their turn before more are refused with `429`. |
| `CAIRN_CHART_CACHE_SECONDS` | `600` | How long a computed chart output is reused; a refreshed result is never hidden by it. |
| `CAIRN_EMBED_ORIGINS` | any site | Sites that may show an [embedded tile](./embeds.md) in a frame: comma-separated origins such as `https://wiki.example.org`, or `https://*.example.org` for subdomains. Unset or `*`, any site; `none`, no site. |
| `CAIRN_READ_RATE_LIMIT` | `300` | Requests a minute one address may make, signed out, or one viewer or API token account, for results, chart and dashboard data; then `429`. An IPv6 address counts as its /64. Per replica. The [MCP endpoint](./mcp.md#remote-over-http) also applies it to each token. |
| `CAIRN_SCHEDULER_TICK_MS` | `10000` | How often the scheduler looks for stored queries that are due, in milliseconds (at least `1000`). |
| `CAIRN_UNSAFE_ALLOW_WRITABLE_ROLE` | unset | Set to `1` to let queries run on a data source whose role holds write grants (INSERT, UPDATE, DELETE or TRUNCATE on a table, CREATE on a schema or the database). Without it such a source is refused (`503`). Superuser, `dblink`, usable foreign servers, `pg_read_server_files`, `pg_write_server_files`, `pg_execute_server_program` and `pg_signal_backend` are refused either way, as is a source confined to the app database. Do not set it in production: it removes the first of the [three read-only layers](./security.md#read-only-three-times-over). |
| `CAIRN_MCP` | on | `off` (or `false`, `0`, `no`) turns the [MCP endpoint](./mcp.md#remote-over-http) (`POST /mcp`) off: it answers `404`. |

A query can set its own time limit and row cap under *Run limits* in its About
panel; the server's ceilings above still apply. A run past its limit answers
`408` with `details.timedOut`.

Every run holding a connection to a data source is listed in `active_runs`
with its backend pid, and shown under **Settings → Running now**, where an
editor can cancel it. Cancelling calls `pg_cancel_backend` with the same
read-only role, so it stops in the database at once, from any replica; the
cancelled run answers `409` with `details.cancelled`. The workbench's *Run*
button turns into *Cancel* while a preview runs, and *Run and store* into
*Cancel run*. Rows left behind by a crashed process are pruned after two hours.

## Version

The sidebar shows signed-in accounts what is running, and offers a reload to a
tab loaded from an older version. `CAIRN_COMMIT` is the full 40-character hash
of the commit that runs; without it, or with anything else, the sidebar says
`dev`. The container image sets it, so a deployment has nothing to add.

## Behind a proxy

Cairn takes a caller's address from the proxy in front of it, for the login
throttle and the read rate limit. **`CAIRN_TRUSTED_PROXIES` defaults to `1`,
which trusts the last `X-Forwarded-For` entry even when no proxy sets it: a
deployment that is reachable directly must not rely on it**: name a header
the proxy writes with `CAIRN_CLIENT_IP_HEADER`, or give the real number of
proxies. `0` reads no address: every caller is `unknown`, all logins share one
throttle bucket, and all such readers share one read budget of ten times
`CAIRN_READ_RATE_LIMIT`. Details in
[Security](./security.md). `CAIRN_ALLOWED_ORIGINS` adds hostnames that may make
state-changing requests when the studio is served from more than one (also in
[Security](./security.md)). `CAIRN_URL` and `CAIRN_TOKEN` configure the
[MCP server](./mcp.md) process that talks to a Cairn, not Cairn itself.
