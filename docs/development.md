# Development

Setting up a local environment, the toolchain, tests and how the container is published.

## Setting up by hand

The quick start in the README does this for you with `npm run dev:demo`. By hand:

```bash
npm run dev:db -- --blokli   # a local PostgreSQL, with a made-up Blokli index to query
npm run hash-password        # choose the super admin password; prints its hash
```

Put what `dev:db` prints, and the hash, in `.env.local`:

```dotenv
APP_DATABASE_URL=postgresql://cairn:…@127.0.0.1:54329/cairn
APP_CHARTS_DATABASE_URL=postgresql://cairn_charts:…@127.0.0.1:54329/cairn
APP_FRAGMENTS_DATABASE_URL=postgresql://cairn_fragments:…@127.0.0.1:54329/cairn
DATA_SOURCES='[{"id":"piz-palu-prod","label":"Demo (piz-palu-prod)","databaseUrl":"postgresql://blokli_reader:…@127.0.0.1:54329/blokli_demo"}]'
CAIRN_SUPER_ADMIN_PASSWORD_HASH=scrypt:15:8:1:…
```

The local database is set up like a real deployment: the app connects as
`cairn`, an ordinary role that owns its database, and every TCP connection
needs a password (generated once, kept in `.pgdata`, and printed again on each
start). Only the socket in `.pgdata`, readable by you alone, lets the
superuser in without one. A `.pgdata` made by an older `dev:db` is converted on
its next start — its tables are handed to `cairn` — so update `.env.local`
with the new URLs it prints.

Then `npm run dev`, open <http://localhost:3000/>, sign in, import
[`examples/bundles/gnosis-vpn.json`](../examples/bundles/gnosis-vpn.json) under
**Settings → Bundles** for ready-made dashboards. The demo index registers its
three exits in a service registry, so the bundle finds them on its own.
`--blokli` rebuilds the demo index each time it is given, dated up to today.
`npm run dev:db -- stop` stops the database and `-- reset` deletes it.

(`dev` runs on webpack, like `build`: in the Nix shell `node_modules` is
symlinked into the Nix store, outside the project, and Turbopack refuses to
resolve `next` from there.)

## Toolchain

The repository ships a Nix flake with Node 22 and `psql`. With direnv installed:

```bash
direnv allow
```

`nix fmt` formats the Nix; application code goes through `npm run format`, which
runs oxfmt with the project's own configuration. The shell loads on `cd` into the
directory, and `.env.local` (git-ignored) is
sourced for `DATA_SOURCES` and friends. Without direnv, `nix develop`
gives the same shell. Without Nix, install Node 22.13 or newer by hand.

After changing `package.json` or `package-lock.json`, refresh the Nix dependency
pin before committing:

```bash
npm run nix:refresh-deps
```

Renovate keeps dependencies up to date and lists pending updates in the
"Dependency dashboard" issue. An npm update opens a PR only once its box is
ticked there; a workflow then refreshes the Nix hash on that PR. GitHub Actions
updates open on their own, pinned by commit.

## Build and run

```bash
npm run build && npm start
```

`/api/health/live` is for liveness; `/api/health/ready` answers 503 unless the
app database (when configured) and at least one data source answer.

## Tests

```bash
TEST_ADMIN_DATABASE_URL=postgresql://postgres:…@localhost/postgres npm test
```

The integration suite builds throwaway databases using that superuser
connection, and is skipped without it. With `npm run dev:db`, use the
socket URL it prints (`postgresql://postgres@localhost:54329/postgres?host=<repo>/.pgdata`). Its data sources are loaded from
[`test/fixtures`](../test/fixtures): a Blokli-shaped index, which also lets it
run every query of the Gnosis VPN example bundle. Node 22.18 or newer runs the TypeScript
directly; nothing else is needed.

Test files run in parallel (`--test-concurrency=4`, set in `npm test`); each
database-backed file builds its own databases, so they do not interfere. On a
12-core laptop the suite takes about 67 s with one file at a time, 37 s with
four and 35 s with eight or more.

`sh scripts/with-test-db.sh npm run test:coverage` runs the suite with Node's
built-in coverage and writes `coverage/lcov.info`. CI runs it in its own job
and uploads the file to Codecov when the repository secret `CODECOV_TOKEN`
exists; without it the upload is skipped.

The Nix store cache is the Cachix cache named by the repository variable
`CACHIX_CACHE`. With the variable set, every run pulls from it, so the cache
must be public or pull requests from forks and without secrets fail. Without
the variable the step is skipped. Only pushes to `main` and `v*` tags push to
the cache, using the secret `CACHIX_AUTH_TOKEN` of the `cachix` environment,
which is restricted to those refs. Any collaborator with write access can push
a `v*` tag and so enter that environment: add a tag ruleset that limits
creating `v*` tags to admins.

## Container publishing

The image is built from the flake, so the container and the development shell
resolve the same pinned toolchain:

```bash
nix build .#container   # Linux only; dockerTools does not run on macOS
docker load < result
```

`nix build .#cairn` produces the same application tree without wrapping it in
an image, and `result/bin/cairn` runs it directly. Both use Next's standalone
output, so only the dependencies `next build` actually traced are shipped.

The `Publish container` workflow type-checks and lints every pull request, and on
a push to `main` or a `v*` tag builds the image and publishes it to
`ghcr.io/jeandemeusy/cairn`. Every build receives an immutable
`sha-<full-commit-sha>` tag; version tags and the mutable `main` convenience tag
are also published.
