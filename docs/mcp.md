# MCP server

A small [Model Context Protocol](https://modelcontextprotocol.io) server in
[`mcp/`](../mcp) lets an assistant read a Cairn: which queries and dashboards
there are, what a chart shows now, which SQL produced it, and what reads what.

It is read-only by construction. It talks to Cairn only through the
[public API](./api.md), with GET requests and no credentials, so it sees what an
anonymous visitor sees. `public` and `unlisted` items are readable; `private`
ones answer "not found". It runs no SQL and changes nothing.

## Running it

It needs Node 22.18 or later and has no dependencies to install.

```bash
CAIRN_URL=https://cairn.example.org node mcp/src/main.ts
```

It speaks the protocol over stdin and stdout. To use it from an assistant,
register it as a stdio server. For Claude Code:

```bash
claude mcp add cairn --env CAIRN_URL=https://cairn.example.org -- node /path/to/cairn/mcp/src/main.ts
```

Other clients take the same command and environment in their own settings.

## Tools

| Tool | Reads |
|---|---|
| `list_sources` | The data sources (`network` ids). |
| `list_queries`, `get_query` | Queries; one query with the SQL of its current version. |
| `get_query_result` | A query's stored result, paged. Never runs it. |
| `list_charts`, `get_chart` | Charts; one chart with the SQL of the query it reads. |
| `get_chart_data` | The rows a chart draws, optionally under dashboard filters. |
| `list_dashboards`, `get_dashboard` | Dashboards; one with its filters and widgets. |
| `get_dashboard_data` | What every chart of a dashboard shows, in one call. |
| `get_lineage` | What reads what, or everything a node depends on and feeds. |

The list tools take an optional `search`. Tools that return rows take a `limit`
(100 by default, 10 per chart for a dashboard) and say how many rows there were.
An answer is cut at 60,000 characters.

"What is the latest value of chart X, and which SQL produced it?" is
`get_chart_data` then `get_chart`.

## Limits

- Private items are invisible. A chart on a private query answers with its
  definition but no SQL, and says why.
- Anonymous reads are rate limited by Cairn. The server reports the wait.
- Access to private items needs a read-only [API token](./api.md#api-tokens),
  which this server does not send yet.
