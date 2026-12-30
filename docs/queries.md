# Writing queries

SQL with placeholders, parameters, lists, fragments and stored fragments.

Saved queries are SQL with a few placeholders, recognized only outside strings
and comments:

| Placeholder | Becomes |
|---|---|
| `{{name}}` | A declared parameter, bound as `$n::type` — never pasted into the SQL. Types: `text`, `integer`, `number`, `boolean`, `date`, `timestamp`, `address`, `text[]`, `integer[]`, `address[]`, `enum`. |
| `{{list:name}}` | A list kept under Manage → Lists, as an array of its type (`text[]`, `numeric[]`, `bytea[]`): the values kept for the data source the run reads, and those kept for all of them. |
| `{{source}}` | The id of the data source the run reads (also `{{network}}`). |
| `{{> slug}}` | Another saved query of kind `fragment`, inlined in parentheses: `FROM {{> paid-orders}} AS o`, `WITH o AS {{> paid-orders}}`, or — for an expression fragment — `SELECT {{> cents(amount)}}`. |
| `{{> slug(a, name => b)}}` | A fragment with arguments, given in order or by name. Each argument is an SQL expression, inlined in parentheses; it cannot contain `{{`, but `$name` passes on an argument of the fragment it is written in. |
| `{{$name}}`, `{{$name = default}}` | Inside a fragment: an argument. A fragment run on its own uses the default, or `NULL`. |

`$1`-style parameters and a second statement are rejected before anything runs.
`{{exits}}`, from before lists existed, still reads the list named `exits`.

**Fragments** are reusable SQL. One that is a query (it starts with `SELECT`,
`WITH`, `VALUES` or `TABLE`) stands in for a table; anything else is an
expression and stands in for a value, so the same mechanism covers a shared
population and a shared formula. A fragment cannot use itself, directly or not.

**Built-in fragments** come with Cairn, for reading an event log such as
Blokli's or blokli-light's, so a query does not have to repeat them:

| Fragment | Gives |
| --- | --- |
| `event-logs(signatures)` | The logs of the given events with their block time, less those a reorg removed: `FROM {{> event-logs(ARRAY[event_topic('Transfer(address,address,uint256)')])}} AS e`. |
| `topic(topics, n)`, `topic-address(topics, n)`, `topic-uint(topics, n)` | An indexed argument: its 32 bytes, an address, a number. 1 is the first. |
| `data-word(data, n)`, `data-address(data, n)`, `data-uint(data, n)`, `data-bool(data, n)`, `data-bytes(data, n)` | An argument that is not indexed, by its 32-byte word: its bytes, an address, a number, a boolean, a `bytes` or `string`. 0 is the first. |
| `uint56(bytes)`, `uint256(bytes)`, `int256(word)` | A number: up to 7 bytes as a `bigint`, up to 32 as an exact `numeric`, a signed word. |
| `token-amount(bytes, decimals)` | An amount in whole tokens, exactly; 18 decimals unless given. |
| `hex(bytes)`, `short-hex(bytes)`, `from-hex(text)` | Bytes as `0x…` text, as a short label, and back. |
| `zero-address` | The address mints come from and burns go to. |

They are listed with the other fragments, marked as built in, and are read only:
fork one to change it. A fragment saved under the same name is used instead,
until it is archived. The ones that read numbers need a data source on
PostgreSQL 16 or newer. They are in
[`lib/query/builtin.ts`](../lib/query/builtin.ts); an upgrade that changes one
reruns the queries that use it.

**Stored fragments.** A fragment of kind query that takes no arguments or
parameters can be given a refresh interval, like a query. Cairn then computes
it once per data source on that schedule into a table of its own, and the
queries that name it read that table instead of computing it again, however
many of them there are. A query is read from stored fragments only when every
table it then reads is one — the data source cannot be reached from there —
and when each fragment it names has been stored; otherwise it runs as it
always did, so storing a fragment can make a query faster but never fail.
Reading stored rows needs `APP_FRAGMENTS_DATABASE_URL` (see [Configuration](./configuration.md)).

- A refresh builds a new table and swaps it in; a failed one keeps the last
  rows serving and is recorded on the fragment.
- A query over stored fragments is stale, and rerun, as soon as one of them is
  refreshed. The scheduler refreshes fragments first, so that happens in the
  same pass.
- A fragment that reads the whole history can refresh from a block instead:
  return a `block_number` column and use `{{since_block}}`, which is the block
  to read from (0 outside a refresh, so the fragment still reads everything
  when it runs on its own). A refresh deletes the stored rows from
  `CAIRN_FRAGMENT_REORG_BLOCKS` below the highest block stored, reads the
  fragment from there and inserts the result. That is right when a row below
  the margin does not depend on rows after it; one that does is repaired by the
  full rebuild, which also happens when the SQL or a list changes and every
  `CAIRN_FRAGMENT_REBUILD_SECONDS`.
- `{{since_block}}` is reserved, like `{{network}}`.

Editors can add SQL assertions to a fragment. Each must return exactly one
boolean and can call the fragment with `{{> slug(...)}}`. Run it on a chosen
data source against the current draft, without saving it or storing a result.
The change-impact panel lists dependent queries, fragments and dashboards.

**Lists** keep values out of the SQL, so editors change them without a new
version: the accounts to leave out, the regions that count. Each value belongs
to one data source or to every one. A list's values are part of each stored
result's inputs: changing them makes the results of the queries that read it
stale, and the scheduler reruns those. Removals are recorded, not deleted.

**Versions are immutable.** Saving SQL creates the next version; nothing edits
one in place, including a hand-written `UPDATE`, which a trigger refuses.
Archiving a query hides it but keeps its history.

**Results are materialized** into tables of their own in the app database, in
the `results` schema. Reading a result never runs the query. A result records
which fragment versions and list values produced it; when either changes, it is
reported `stale`.

**Scheduling.** A query with `refreshSeconds` (60 or more) is rerun on that
interval, and within one scheduler tick (10 s) of its inputs changing. One
replica leads, through an advisory lock in the app database; the others take
over if it goes away. A failed run keeps the previous result serving and
records the error on it. At most `CAIRN_SCHEDULER_CONCURRENCY` scheduled runs
are in flight at once.

**Errors in SQL** come with their place: the line and column in the query as it
was written, not in the statement sent to the database. The editor marks the line,
and names the fragment and its line when the error is inside one (`position` in
the answer of `/api/v1/run`). An error met while rows are read, such as a
division by zero, has none.

**Query health** under Manage shows active runs, problems with default
parameter values on each source, affected dashboards, and how long runs take:
each query's median and 95th-percentile run time over the last day, week or
month, slowest first, the database time all its runs took together, and any one
query's runs over time against its time
limit (`/api/v1/runs/times`). **All runs** lists every recorded run, filterable
by query, source and status and paged as far back as history goes
(`/api/v1/runs/history`). Preview runs are not recorded. Next to its schedule, a
query shows what that schedule comes to in a day: its runs on every source, times
its usual run time. The sidebar and the
**Query health** tile count the scheduled queries and stored fragments whose
last two runs failed (`/api/v1/runs/failing`).

**Several data sources.** A query runs on one, or on all of them with their
rows stacked under a `network` column — useful when they share a schema, like
production and staging. A query whose figure only means something per source
sets `combine: "hidden"`. A dashboard's data source variable decides whether
viewers may pick *All, stacked* and can restrict which configured data sources
appear. When restricted, *All, stacked* combines only the allowed sources.

In the editor: highlighting, completion of tables, columns, fragments, lists and
placeholders (type `{{`), Cmd/Ctrl+Enter to run (the selection only, when there
is one), Cmd/Ctrl+S to save, Cmd/Ctrl+/ to comment lines, Shift+Alt+F to format
(an in-house formatter, [`app/(studio)/sql-format.ts`](../app/(studio)/sql-format.ts),
that changes only whitespace and the case of keywords), and **Explain** /
**Explain and measure** (`EXPLAIN ANALYZE`, in the same read-only transaction
and time limit) in the Run menu. The editor is a highlighted `<textarea>`
written for this repository rather than an editor package, so the Nix
`npmDepsHash` is untouched.
