# Security

The super admin password, sessions and the proxy in front, and how Cairn keeps its queries read-only.

## Editing, sessions and the proxy

Signing in takes one password, which lets you edit: `npm run hash-password` prints the hash
to put in `CAIRN_SUPER_ADMIN_PASSWORD_HASH` (its former name,
`CAIRN_EDITOR_PASSWORD_HASH`, is read only while the new one is absent); the
password itself is never stored.
Changing the variable and restarting rotates it; unsetting it (both, if the old
one is still set) disables the account and ends its sessions. Underneath it is one `super-admin` account in a `users`
table — sessions, authorship and rate limiting all key on a user — so more
editors are more rows, not a redesign.

An account has one of three roles. A **viewer** signs in and reads but cannot
edit: every route that changes stored state or runs SQL refuses them with a
403. They see everything an editor sees except archived content and the
detail of failures: private and unlisted queries and dashboards included,
which the public does not see. An **editor** edits.
An **admin** is an editor who also manages accounts. The account the
environment variable manages is an admin.

Admins manage accounts in Settings, Users: they list email addresses with a
role, and each address gets an account with no password and a link. The link
(`/accept?token=…`) lets its owner choose a password (12 characters or more),
works once and expires after 48 hours; whoever issued it hands it over. A new
link, which also serves to reset a forgotten password, replaces the previous
one, and setting a password ends the account's other sessions. Only a SHA-256
of a link's token is stored. Roles change at any time and apply to the next
request; disabling an account ends its sessions. The last administrator cannot
be demoted or disabled, and the environment-managed account is changed only
through the environment. Each of these changes is written to an audit log,
which Settings, Users shows, in the transaction that makes the change.

Anyone signed in with an email can change their own password on their account
page, behind their name in the sidebar, under the same length rules. It takes a session, never an API token,
and the current password; a wrong one counts as a failed login, under the same
limits, so the form is no second way to guess it. Each check of it is kept with
the login attempts (below), and an account may make 10 requests with the right current password a minute. The new
password must differ from the current one. The change ends the account's
other sessions, replaces the current one, revokes its API tokens, removes its
unused links and is audited as `account.password_change`, all in one
transaction. The super admin's password is changed only through the
environment.
Login attempts (address and username) are kept for audit: successful ones for
90 days, failed ones for one day.

People sign in with their email and password. Leaving the email empty signs in
as the environment-managed account, the **super admin**, with the shared
password, which stays as the way in when no one else can be. The super admin is
an `admin` like any other, with one difference: it can be changed only through
the environment, never demoted or disabled from Settings. It is a name for that
account, not a role above `admin`.

Sessions are `HttpOnly`, `SameSite=Strict` cookies (`__Host-` and `Secure` in
production) backed by the database, so every replica honours them. Ten failed
logins from one address, or two hundred from everywhere, in 15 minutes locks
logins for 15 minutes — except, for the second, from an address that signed in
successfully in the last day, so an attack cannot lock the editors out.

The address is the one the proxy in front saw (an IPv6 address counts as its
/64 and an IPv4-mapped one as IPv4, in the throttle and the rate limits): the entry
`CAIRN_TRUSTED_PROXIES` places from the right of `X-Forwarded-For` (1 by
default — one reverse proxy), never what the client wrote further left. Set
it to the number of proxies the request crosses, or set
`CAIRN_CLIENT_IP_HEADER` to a header your proxy sets itself (`x-real-ip`,
`cf-connecting-ip`).

**A deployment with no proxy in front must set `CAIRN_TRUSTED_PROXIES=0`** (or
use `CAIRN_CLIENT_IP_HEADER`). The default of 1 trusts the last entry of
`X-Forwarded-For`, and when nothing sits in front, the client writes that entry:
it can then pick its own address, which defeats the per-address login throttle
and the read rate limit, and lets it lock out any address it names. With `0`,
Cairn reads no address at all and every caller is `unknown`: the read rate
limit and the login throttle put them all in one bucket (the link-accept limit
skips them), so 10 wrong passwords lock every login out for a while and all
signed-out readers share one read budget of ten times `CAIRN_READ_RATE_LIMIT`
(Cairn logs a warning the first time). That budget is a trade-off: one busy
client can use it up for everyone, which is why such a deployment should name
the client address instead. A deployment reached directly, or behind a proxy that sets a
header of its own, should set `CAIRN_CLIENT_IP_HEADER` to that header (or give
`CAIRN_TRUSTED_PROXIES` the real number of proxies) instead of `0`.

State-changing requests from another origin are refused; set
`CAIRN_ALLOWED_ORIGINS` if the studio is served from a second hostname.
Pages and API responses carry a Content Security Policy (scripts, styles,
images and requests from the app's own origin only; no framing), `nosniff`, a
strict referrer policy, `Cross-Origin-Opener-Policy` and, in production, HSTS
(`next.config.ts`). The policy is set by `proxy.ts`, whose matcher skips
`/_next/static`, `/_next/image` and `/favicon.svg`: those hashed build files
and the icon carry no policy, as they have no inline script to allow.

Cache headers follow who may see the answer. A route that depends on the
caller (dashboards, queries, results) sends `public, max-age=15` for the public,
`private, no-store` for a signed-in reader and `no-store` for a private item,
all with `Vary: Authorization, Cookie`. Sign-in, account and token routes, and
errors, send a plain `no-store`, without `Vary`, as they are never shared. An
uploaded image is `private, max-age=3600` only when it is shown on a public or
unlisted dashboard; one only an editor can read is `private, no-store`. (Before
this was fixed every image was `private, max-age=3600`.)

Request bodies are read with a byte cap and refused with `413` past it: 1 MiB
for JSON, 8 MiB for a bundle sent for import, 2 MiB for an image. The cap is
applied to the stream, so a missing or false `Content-Length` does not get
around it. Spending an account link (`POST /api/v1/auth/accept`) is limited to
10 attempts a minute per address, since it hashes a password; a dead link is
refused before anything is hashed. Changes to who can read a query or a
dashboard (`query.visibility`, `dashboard.visibility`) and bundle imports and
removals (`bundle.install`, `bundle.remove`) are audited, without SQL in the
detail. A removal is one transaction: the archiving and its audit entry commit
together or not at all. An import creates and updates its items one store call
at a time, each committed on its own; what it then retires and its `bundle.install`
entry are written in one final transaction. So a crash during the import can
leave some items created without an entry (the import can be run again), but
an import that archives something never does so without its entry.

## API tokens

A read-only token (see [API](./api.md#api-tokens)) is a bearer secret for one
account, stored hashed and revocable. It reads what that account reads and is
refused on every method but `GET` and `HEAD`, on the account and token routes
and on the administrator routes, whoever owns it, so a leaked token cannot
change anything or make another token. It is looked up on every request:
disabling the account, changing its role, an end date or revoking it applies on
the next one. Disabling an account, a password reset or change and a new
environment password for the super admin revoke every token the account held, so taking an
account back also takes back what was made from it. An account holds at most 25
active tokens. Reads through a token, and by a viewer's session, count against the
`CAIRN_READ_RATE_LIMIT` budget of the account; an editor's session is not
limited. The budget is per account and per replica, so a shared viewer login
(a wall display, a team account) counts as one reader. The MCP endpoint limits tokens too (below). Making and revoking are
audited as `token.create` and `token.revoke`, and the secret is in no log or
audit entry. A token sits in a header, so keep it out of URLs, shell history and
shared logs.

## MCP endpoint

`POST /mcp` (see [MCP server](./mcp.md#remote-over-http)) lets an assistant read
a Cairn with only an address and a token. It exposes what the API exposes to the
same caller and nothing more: its tools call the API's read routes inside the
process, as a `GET` carrying the caller's `Authorization` header and address
headers, so the audience, the cache headers and the rate limit are the API's.
No tool runs SQL or changes anything, and none can reach a route that is not in
the table in `lib/mcp/client.ts`, which a test checks against the tools.

- **Cookie-free.** Only an API token identifies a caller. The session cookie is
  never read, so a page on another site has nothing to ride on, and a cookie
  next to a bad token does not rescue it.
- **No anonymous fallback.** A token that is unknown, revoked, expired or whose
  account is disabled answers `401`, as does any `Authorization` value that is
  not a Cairn token. Without the header the caller is an anonymous visitor.
- **Browsers refused.** A request with an `Origin` header (or a `Sec-Fetch-Site`
  other than `none`) answers `403`, which also stops DNS rebinding, and no CORS
  header is sent, so a browser cannot call it. There is no allowlist.
- **Token handling.** The token is read from the header only. It is never
  logged, and anything shaped like a token is blanked in an answer, even when a
  caller echoes one in an argument. Rate limits remember a hash, not the token.
- **Limits.** Bodies are at most 64 KiB, one message per request, JSON only; an
  answer is cut at 60,000 characters. Each address and each token has the
  `CAIRN_READ_RATE_LIMIT` budget on this endpoint. An address the proxy did not
  report (see `CAIRN_TRUSTED_PROXIES`) is not limited per address.
- **Off switch.** `CAIRN_MCP=off` (or `false`, `0`, `no`) answers `404`.
- **Headers.** A tool's read is made in process and carries only the
  credential, the host and the client address header (the one
  `CAIRN_CLIENT_IP_HEADER` names, or `X-Forwarded-For`). The cookie and every
  other header of the caller are left behind.
- **Errors.** A failure that is not a plain API answer (a tool that threw on its
  own input) answers `Internal error`; its text stays in the server.
- Answers are `Cache-Control: no-store` with `Vary: Authorization`.

## Embedded tiles

A link made under **Embed…** is a bearer secret for one chart, stored hashed and revocable (see [Embeds](./embeds.md)). Framing is allowed on `/embed/*` only, by default for any site and otherwise for the origins in `CAIRN_EMBED_ORIGINS` (`none` turns it off); everything else keeps `X-Frame-Options: DENY` and `frame-ancestors 'none'`. The link opens no API route and is not a session. Making and revoking links is for editors and is audited as `embed.create` and `embed.revoke`.

## Read-only, three times over

Queries are stored, versioned and run by the application, against your data
sources, and **only ever read them**. Every query runs through one
path (`lib/query/runner.ts`) that enforces this three times over:

- **The role.** Before a data source's first query, and every five minutes after,
  its role is checked for any way to write — superuser, CREATE on the database
  or a schema, INSERT/UPDATE/DELETE/TRUNCATE on any table; membership in
  `pg_write_all_data`, `pg_read_server_files`, `pg_write_server_files`,
  `pg_execute_server_program`, `pg_signal_backend`; a role it can switch to
  that could write (a `NOINHERIT` membership); `dblink`, `lo_import`/
  `lo_export` or the server-file functions; a usable foreign server. If it
  finds one, queries on that source are refused with a message naming it.
  Reading more than you meant to share is not something it can see: grant
  only the tables the dashboards need (`pg_read_all_data` is allowed, since
  it cannot write).
- **The transaction.** Every run is `BEGIN READ ONLY`, with a time limit.
- **The statement.** The SQL becomes the body of `DECLARE … CURSOR FOR`, which
  only accepts a query, wrapped as a subquery, where a data-modifying CTE is a
  syntax error, and sent through the extended protocol, which refuses a second
  statement.

The override `CAIRN_UNSAFE_ALLOW_WRITABLE_ROLE=1` waives only plain write
grants (INSERT, UPDATE, DELETE, TRUNCATE on a table, CREATE on a schema or the
database). Superuser, `dblink`, foreign servers, the server-file and
`pg_signal_backend` roles are refused with it set too. The role behind
stored fragments (`APP_FRAGMENTS_DATABASE_URL`) and the charts role
(`APP_CHARTS_DATABASE_URL`) must belong to no role at all, inherited or not: a
`NOINHERIT` membership can be entered with `SET ROLE` or
`set_config('role', …)`. Both checks are one module (`lib/db/role-audit.ts`).

A run is also bounded in bytes (`CAIRN_RESULT_MAX_BYTES`,
`CAIRN_STORED_RESULT_MAX_BYTES`, `CAIRN_CHART_MAX_BYTES`), so a few very wide
rows cannot fill the server's memory or disk.

`BEGIN READ ONLY` does not stop everything. A role may always signal its own
sessions, so a query can call `pg_terminate_backend` or `pg_cancel_backend` on
another backend of the same role (another run of Cairn's on that source), and
`pg_notify` works inside a read-only transaction. Neither changes data. Use a
role of its own for Cairn on each source, so there is no one else's session
to reach.

After every run the connection is reset with `DISCARD ALL` before it returns
to the pool, so nothing a query sets on its session — an advisory lock, a
`set_config` — outlives it. On PostgreSQL 14 and older, `public` grants CREATE
to everyone by default; revoke it (`REVOKE CREATE ON SCHEMA public FROM
PUBLIC`) or the role check will refuse the source.

`queryDatabaseUrl` on a data source (or `QUERY_DATABASE_URL` for a single one)
sends saved queries to a different connection — a read replica, say — and
defaults to `databaseUrl`.

### Upgrading

Role checks are stricter than in earlier releases, and a source or role that
passed before may now be refused with a `503` that names the reason:

- With `CAIRN_UNSAFE_ALLOW_WRITABLE_ROLE=1`, only plain write grants are
  waived. A superuser role, `dblink`, a usable foreign server and the
  server-file or `pg_signal_backend` roles are no longer.
- A role it could switch to (a `NOINHERIT` membership) that is a superuser,
  has `CREATEROLE`, or can use `dblink` or a foreign server now counts too.
- The fragments role (`APP_FRAGMENTS_DATABASE_URL`) must belong to no role,
  inherited or not.
- The charts role (`APP_CHARTS_DATABASE_URL`) is refused if it holds a
  grant on a single column, owns a relation, or can use a foreign server or
  foreign-data wrapper.
- Results are capped in bytes (see `CAIRN_RESULT_MAX_BYTES` in
  [configuration](./configuration.md#run-limits)). A byte limit that is set
  to something other than a positive integer is an error, not ignored.
