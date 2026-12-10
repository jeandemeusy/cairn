# API

The public JSON API. Assistants can read it through the [MCP server](./mcp.md).

Reads are public for `public` and `unlisted` queries; `private` ones answer 404
unless signed in. Everything that runs SQL ad hoc or changes state requires a
session.

| Route | |
|---|---|
| `POST /api/v1/auth/login` `{password}` · `POST /api/v1/auth/logout` · `GET /api/v1/auth/session` | Sign in and out. |
| `GET /api/v1/networks` | Data source ids and labels. |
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
| `GET /api/v1/dashboards/:slug/data?v.name=` | Every widget's rows in one call. |
| `GET·POST /api/v1/dashboards/:slug/embeds` · `DELETE …/embeds/:id` | Embed links for one chart of the dashboard: list, make (`{visualization, label?, expiresInDays?}`; the link is in the answer once), revoke. Editors only. See [Embeds](./embeds.md). |
| `GET /api/v1/dashboards/:slug/bundle` | The dashboard as a bundle file. Editors only. |
| `GET·POST /api/v1/bundles` `{bundle \| url, replace?}` · `POST /api/v1/bundles/preview` | Imported bundles; import one; what an import would do. |
| `GET·DELETE /api/v1/bundles/{name}` | What removing a bundle would archive and keep; remove it. |

In the API a data source is a `network` (the name it had first). `network=all`
(the default where accepted) stacks every source's rows under a leading
`network` column; a query with `combine: "hidden"` has no such view. Charts
always see a `network` column, even for one source, so a chart that counts or
splits by source works whichever one a viewer picks.
