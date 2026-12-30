# API

The public JSON API. Assistants can read it through the [MCP server](./mcp.md).

Reads are public for `public` and `unlisted` queries; `private` ones answer 404
unless signed in. Everything that runs SQL ad hoc or changes state requires a
session.

## API tokens

A script or tool that is not a browser can read as a signed-in account with a
read-only token. Any account makes its own under **Connect → API tokens**; the
secret is shown once. Send it on every request:

```
curl -H "Authorization: Bearer cairn_t_…" https://cairn.example.org/api/v1/dashboards
```

The studio writes such commands for you: **Connect → MCP and API**, and **Use in
code** under a query's stored result or in a dashboard tile's menu. They hold
a placeholder where the token goes, never a token.

A token reads what its account reads, private items included, and only that:

- Any method but `GET` and `HEAD` answers `403`, so nothing changes and no SQL
  runs, whoever owns the token.
- Account, token and other administrator routes answer `403` too: sign in with a
  session for those.
- A token that is unknown, revoked, expired or whose account is disabled answers
  `401`, the same for every reason. Revoking, disabling or demoting applies on
  the next request.
- Disabling an account, changing its password or setting one through a link, and
  changing the super admin's password in the environment all revoke every token
  the account held, so enabling it again does not bring them back.
- A request whose `Authorization: Bearer` value starts with `cairn_t_` is read as
  that token alone; its cookie, if any, is ignored. Any other bearer value, such
  as one an authenticating proxy adds, is left alone.
- Answers made for a signed-in reader, by token or by cookie, are sent
  `Cache-Control: private, no-store`, with `Vary: Authorization, Cookie`, so a
  shared cache never keeps them. Only answers for the public are `public`.
  Routes that are never shared (sign-in, account and token routes, errors) send
  a plain `no-store` without `Vary`. An image is `private, max-age=3600` when it
  is shown on a public or unlisted dashboard and `private, no-store` otherwise.
- Request bodies are capped: 1 MiB of JSON (8 MiB for a bundle, 2 MiB for an
  image upload), then `413`. `POST /api/v1/auth/accept` allows 10 requests a
  minute per address, then `429`.

| Route | |
|---|---|
| `POST /api/v1/auth/login` `{username?, password}` · `POST /api/v1/auth/logout` · `GET /api/v1/auth/session` | Sign in and out. `username` is an email; leave it out to sign in as the super admin with the environment's password. Signing in ends the session the browser held. |
| `GET·POST /api/v1/auth/password` `{currentPassword, newPassword}` | The signed-in account's own password, by session only. `GET` says whether it can be changed here (`{managedByEnv, variable}`). `POST` ends the other sessions, revokes the API tokens and sends a new session cookie. `403` for a wrong current password, which counts as a failed login (`429` past that limit, or past 10 requests a minute with the right current password), `409` for the super admin or an account changed meanwhile. |
| `GET·POST /api/v1/auth/tokens` `{label?, expiresInDays?}` · `DELETE /api/v1/auth/tokens/:id` | The signed-in account's own API tokens: list, make (the secret is in the answer once), revoke. By session only. |
| `POST /mcp` | The [MCP server](./mcp.md#remote-over-http) over HTTP: one JSON-RPC message per request, read-only, by API token (or anonymous). Not under `/api/v1`; `GET` answers `405`, a request with an `Origin` header `403`. |
| `GET /api/v1/networks` | Data source ids and labels. |
| `GET /api/v1/version` | What the server runs: `{version, commit}`, `commit` being `null` when unknown. Signed in only, any role. |
| `GET·POST /api/v1/lists` · `PATCH·DELETE /api/v1/lists/:name` · `POST /api/v1/lists/:name/values` · `DELETE …/values/:id` | Lists and their values. Editors only. |
| `GET /api/v1/schema?network=` | Tables and columns the source's role can read. |
| `POST /api/v1/run` `{sql, parameters?, values?, network?, timeoutSeconds?, runKey?, explain?}` | Run unsaved SQL; up to 10,000 rows, nothing stored. `runKey` lets it be cancelled; `explain: "plan" \| "analyze"` returns the query plan instead. |
| `GET /api/v1/runs` · `POST /api/v1/runs/cancel` `{id \| runKey \| query}` | Runs in progress; cancel one, or every run of a query. |
| `GET /api/v1/lineage` | Tables (editors only), fragments, queries, charts and dashboards, and what reads what. |
| `GET·POST /api/v1/queries` | List, create. |
| `GET·PATCH·DELETE /api/v1/queries/:slug` | Read, change metadata, archive. |
| `GET·POST /api/v1/queries/:slug/versions` | History, save new SQL. |
| `POST /api/v1/queries/:slug/fork` `{slug, title?}` | Private copy. |
| `POST /api/v1/queries/:slug/run` `{network?, values?}` | Run now and store the result. |
| `GET /api/v1/queries/:slug/results?network=&limit=&offset=&p.name=` | The stored result. Never runs anything. |
| `GET·POST /api/v1/queries/:slug/visualizations` | Charts on a query. |
| `GET /api/v1/visualizations` · `GET·PATCH·DELETE /api/v1/visualizations/:id` | All charts; one chart. |
| `GET /api/v1/visualizations/:id/data?network=&v.name=` | A chart's rows, from stored results. |
| `POST /api/v1/visualizations/preview` `{query, config, network?, vars?}` | Rows for an unsaved chart. |
| `GET·POST /api/v1/dashboards` · `GET·PATCH·DELETE /api/v1/dashboards/:slug` | Dashboards. |
| `PUT /api/v1/dashboards/:slug/widgets` `{widgets: [...]}` | Replace the layout. |
| `GET /api/v1/dashboards/:slug/data?v.name=&widget=` | Every widget's rows in one call. Repeat `widget=<id>` to read only those; unknown ids are ignored. |
| `GET·POST /api/v1/dashboards/:slug/embeds` · `DELETE …/embeds/:id` | Embed links for one chart of the dashboard: list, make (`{visualization, label?, expiresInDays?, filters?}`, where `filters` fixes dashboard filter values into the link; the link is in the answer once), revoke. Editors only. See [Embeds](./embeds.md). |
| `POST /api/v1/dashboards/:slug/opens` | Counts one opening, sent by the page. `GET /api/v1/dashboards` gives editors the last 30 days as `opens`. |
| `GET /api/v1/dashboards/:slug/bundle` | The dashboard as a bundle file. Editors only. |
| `GET·POST /api/v1/bundles` `{bundle \| url, replace?, archiveDashboards?}` · `POST /api/v1/bundles/preview` | Imported bundles; import one; what an import would do. |
| `GET /api/v1/bundles/updates` | Which imported bundles' files have changed at their URL since. `?recent=1` takes an answer up to half an hour old. |
| `GET·DELETE /api/v1/bundles/{name}` | What removing a bundle would archive and keep; remove it. |

In the API a data source is a `network` (the name it had first). `network=all`
(the default where accepted) stacks every source's rows under a leading
`network` column; a query with `combine: "hidden"` has no such view. Charts
always see a `network` column, even for one source, so a chart that counts or
splits by source works whichever one a viewer picks.
