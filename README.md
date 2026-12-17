<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo/cairn-dark.svg">
    <img alt="Cairn" src="docs/logo/cairn-light.svg" width="300">
  </picture>
</h1>

<p align="center">
  <a href="https://github.com/jeandemeusy/cairn/actions/workflows/publish-container.yaml"><img alt="Publish container" src="https://github.com/jeandemeusy/cairn/actions/workflows/publish-container.yaml/badge.svg?branch=main"></a>
  <a href="https://codecov.io/gh/jeandemeusy/cairn"><img alt="codecov" src="https://codecov.io/gh/jeandemeusy/cairn/graph/badge.svg?token=5PI6HG7AVI"></a>
</p>

Query a database in SQL, keep the answers as charts, and arrange the charts on
dashboards — for anyone to read, with each figure traceable to the SQL behind
it.

Cairn connects to any PostgreSQL database, or one that speaks its protocol
(Supabase, Neon, RDS/Aurora, Timescale, AlloyDB…), through a role that can only
read. It keeps its own state — queries, their versions, stored results, charts,
dashboards, sessions — in a database of its own.

## How it works

`data source → saved, versioned SQL → stored result → charts → dashboards`

- **Queries** are SQL with a few placeholders, saved and versioned. Running one
  and storing it copies its rows into Cairn's own database: its *stored
  result*. A schedule refreshes it.
- **Charts** shape a stored result — count, bucket by day, split into series —
  and never read the data source, so a dashboard stays fast however heavy the
  SQL behind it.
- **Dashboards** arrange charts from any queries, with variables (a time range,
  a data source, a selected value) that viewers change.
- **Bundles** carry a dashboard, its charts and its queries to another Cairn
  as one file.

Everyone can read what is public; editing needs an account; the super admin signs in with a password. The
in-app **Guide** (`/guide`) explains all of it to users; this file is for
whoever deploys and develops it.

## Quick start

```bash
npm ci
npm run dev:demo   # database, demo index, .env.local and the example bundle
npm run dev
```

`dev:demo` starts the local PostgreSQL (or reuses it), rebuilds a made-up
Blokli index as the data source `piz-palu-prod`, writes `.env.local` with a
random super admin password it prints, and imports
[`examples/bundles/gnosis-vpn.json`](./examples/bundles/gnosis-vpn.json). It
never overwrites an existing `.env.local`: it prints the lines to add instead.
Open <http://localhost:3000/> and sign in with the printed password. A database
variable exported in your shell overrides `.env.local`; both `dev:demo` and
the app warn about it, naming the variable.

To deploy, run the container image `ghcr.io/jeandemeusy/cairn` and set the
variables in [Configuration](./docs/configuration.md): at least `DATA_SOURCES`,
`APP_DATABASE_URL` and `CAIRN_SUPER_ADMIN_PASSWORD_HASH`. Setting up a local
environment by hand, and the toolchain, tests and container build, are in
[Development](./docs/development.md).

## Documentation

| | |
|---|---|
| [Configuration](./docs/configuration.md) | Data sources, the app database, run limits. |
| [Security](./docs/security.md) | The super admin password, sessions, the proxy, and why queries stay read-only. |
| [Writing queries](./docs/queries.md) | Placeholders, parameters, lists, fragments and stored fragments. |
| [Charts and dashboards](./docs/charts-and-dashboards.md) | Steps, SQL charts, variables, the dashboard grid. |
| [Embeds](./docs/embeds.md) | Showing one chart on another site with a revocable link. |
| [Bundles](./docs/bundles.md) | Moving dashboards between Cairns as one file. |
| [Search, lineage, guide and sharing](./docs/search-and-sharing.md) | Finding things and choosing who a link opens for. |
| [API](./docs/api.md) | The public JSON routes. |
| [MCP server](./docs/mcp.md) | Reading a Cairn's public data from an assistant. |
| [Development](./docs/development.md) | Local setup, toolchain, tests, container publishing. |
