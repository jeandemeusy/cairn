# MCP server

A small [Model Context Protocol](https://modelcontextprotocol.io) server in
[`mcp/`](../mcp) lets an assistant read a Cairn: which queries and dashboards
there are, what a chart shows now, which SQL produced it, and what reads what.

It is read-only by construction. It talks to Cairn only through the
[API](./api.md), with GET requests. Without a token it sees what an anonymous
visitor sees: `public` and `unlisted` items are readable, `private` ones answer
"not found". With a read-only [API token](./api.md#api-tokens) it sees what the
token's account sees, private items included. It runs no SQL and changes
nothing; Cairn refuses a token on anything but a read.

## Remote (over HTTP)

Cairn serves the same tools itself at `POST /mcp`, so a client that supports
remote MCP servers needs only an address and a token and installs nothing. In
the client's settings add a server with:

- URL: `https://<your cairn>/mcp`
- Header: `Authorization: Bearer cairn_t_...` (a read-only
  [API token](./api.md#api-tokens); create one under Settings, API tokens)

**Settings → MCP and API** has these with your own address, ready to copy.

Leave the header out to read as an anonymous visitor: `public` and `unlisted`
items only. With a token the endpoint reads what the token's account reads.

- It is read-only and stateless: each `POST` carries one JSON-RPC message and is
  answered with one JSON body (`202` with no body for a notification). There are
  no sessions and no streaming, batches are refused, and `GET` and `DELETE`
  answer `405`. It accepts the same protocol revisions as the local server.
- A token that is wrong, revoked or expired answers `401`, never an anonymous
  answer. A cookie is never read: only a token identifies the caller.
- Browsers are refused: a request that carries an `Origin` header answers `403`
  and the endpoint sends no CORS headers. Clients that are not web pages work.
- A message is at most 64 KiB (`413`) and must be `application/json` (`415`). An
  answer is cut at 60,000 characters, as for the local server.
- Reads count against the same per-address limit as the API
  (`CAIRN_READ_RATE_LIMIT`), and a token has its own budget of the same size
  across every address it is used from; over it the answer is `429`.
- To turn it off, set `CAIRN_MCP=off` (`false`, `0` and `no` work too): the
  endpoint then answers `404`. The
  local server below is unaffected.

## Local (stdio)

### Running it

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

#### Reading private items

Set `CAIRN_TOKEN` to a read-only API token (it starts with `cairn_t_`). Create
one in Cairn under Settings, API tokens. The server exits at start if the value
does not look like a token or when `CAIRN_URL` is plain http to another
machine (a token is only sent over https, or to localhost), and without it
behaves as before.

```bash
claude mcp add cairn --env CAIRN_URL=https://cairn.example.org --env CAIRN_TOKEN=cairn_t_... -- node /path/to/cairn/mcp/src/main.ts
```

The token is a password for the account that owns it. Keep it out of your shell
history (set it from a password manager or an unsaved prompt) and out of any
config file that is committed to a repository. The server sends it only in the
`Authorization` header and never prints it. If it is invalid, revoked or
expired, tools answer with an error saying so. Revoke it in Settings when done.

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

- Without a token, private items are invisible. With one, only what the
  token's account can read is visible. A chart on a query that cannot be read
  answers with its definition but no SQL, and says why.
- Reads are rate limited by Cairn. The server reports the wait.
- It only sends GET requests and runs no SQL, with or without a token.
