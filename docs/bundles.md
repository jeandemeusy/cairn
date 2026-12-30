# Bundles

Moving a dashboard, its charts and its queries to another Cairn as one file.

A bundle is a dashboard with everything it needs, as one JSON file: the
dashboard, those its charts link to, the charts, their queries, the fragments
those use, and the definitions of the lists they read (never the values, which
are each Cairn's own). [`lib/bundles/format.ts`](../lib/bundles/format.ts)
describes the format.

- **Export:** an editor downloads one from a dashboard's **Share** menu
  (`GET /api/v1/dashboards/:slug/bundle`). A dashboard that came from a bundle
  exports all of that bundle, under its name, title and description, whichever
  of its dashboards the export starts from.
- **Import:** **Manage → Bundles**, from a file or an https URL. The server
  downloads URLs itself (the page's CSP keeps the browser to its own origin), so
  it only fetches https, from public addresses, at most 5 MB in 10 seconds,
  and checks every redirect again.
- **What it does:** the import first lists what it would create, change, replace
  or remove, a line an item. Opening one shows its settings before and after, and
  the lines of its SQL that change. What was edited here since, or came from
  elsewhere, is listed first as a conflict, your lines against the bundle's. Everything it creates is marked with the bundle's name, so
  importing a newer file of the same bundle updates what the last one created.
  A query, chart or dashboard that came from elsewhere (a chart is matched by
  its key, which can name another bundle's chart) is a conflict, overwritten
  only when asked (`replace`). So is a bundle name already installed from a
  different URL. The source is the URL without its credentials, query string
  and fragment; it only tells URL sources apart, since every file sent as is
  counts as `inline`. Lists are created empty. A query
  or chart an earlier file created and the newer one no longer has is archived.
  A dashboard is not: it stays, with what it shows, unless the import is asked to
  archive those the file lacks (`archiveDashboards`).
- **Updates:** **Manage → Bundles** says when the file at the URL a bundle was
  imported from has changed since, and **Review update** shows what importing it
  would do. Nothing is imported on its own. The files are looked at when the page
  opens, and at most every half hour for the tag on **Bundles** in the sidebar and
  under Manage. An edit made here is not an update: an item the bundle has not
  changed since is listed as edited only here, and stays unless you say otherwise. A bundle imported from a file has no URL to look at: import it from one
  once, such as
  `https://raw.githubusercontent.com/<owner>/<repo>/main/<path>.json`.
- **Removing one:** **Remove…** beside an imported bundle lists what it would
  archive, then archives its dashboards, charts and queries. Lists stay, values
  and all. Either way, something still used from outside the bundle is kept,
  with the reason: a fragment a query of yours inlines, a query a chart of yours
  reads, a chart on a dashboard of yours. Nothing is deleted: archived queries
  are under **Queries → Show archived**, and importing the bundle again brings
  everything back.
- **Built-in fragments** (see [Writing queries](./queries.md)) are not part of a
  bundle, so one that uses them needs a Cairn that has them. A copy an earlier
  file of the bundle brought under such a name is archived, even when something
  else uses it, which then reads the built-in; one edited here is kept.

An example ships in [`examples/bundles`](../examples/bundles):
[`gnosis-vpn.json`](../examples/bundles/gnosis-vpn.json), the Gnosis VPN
dashboards for a Blokli index of the HOPR network. It detects the Gnosis VPN
exits itself from the network's service registry (entries of type `gvpn:exit`:
the registered node is the exit, its JSON metadata names it and says where it
is reached; one that deregisters stays as a former exit, so the traffic it paid
still counts); the list `exits` adds any the
registry lacks, or stands in on a network without one.
They read the raw event log (Blokli's `log` table) and decode the events in
SQL, and time them with the block timestamps of blokli-light's `block` table
(a log whose header is not stored yet has no time, so a window leaves it out
until it arrives); apart from that, only the last indexed block (`chain_info`)
and the contract list (`log_topic_info`) come from Blokli's own tables.

[`gas-market.json`](../examples/bundles/gas-market.json) is the Gnosis gas
market: base fee, tip percentiles, block use and transactions, now and per
hour. It reads the `block_fee` table that blokli-light fills when its fee
collector is enabled (`[fees]`), one row per block, so it needs a data source
whose blokli-light runs with it, `gnosis` by default.

[`hopr-nodes.json`](../examples/bundles/hopr-nodes.json) follows the HOPR
network, one node or one payment channel on chain. The node dashboard takes a node's address and
shows its open channels, those opened and closed, churn, lifespans, the wxHOPR
in them, redemptions, its key binding and announcements, and its Safe: the
wxHOPR in it, what moved, and the nodes that share it. The channel
dashboard takes a channel id and shows its balance over time and every opening,
funding, redemption and closing. Each links to the other. The network
dashboard covers every channel and node: how many are open, the wxHOPR in them,
a table of the nodes, and the
active ones that start closing channels that are already closing, a sign that
their view of the network is outdated. It reads the same
Blokli `log` and blokli-light `block` tables as the Gnosis VPN bundle, from
`piz-palu-prod` by default, and shares no query with it, so either can be
imported or removed alone.
A chart reads its query's whole result, and this network logs millions of channel
events, so the results are kept small: a row per channel, a row per node and day
(hour, for the last three days), and the latest operations.
The Safe's funds come from the wxHOPR transfers in a second data source, `gnosis`
by default. The dashboard reads both sources, and one query runs on both so that a
chart can join them; without the second source those tiles stay empty.
