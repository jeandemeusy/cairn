# Embeds

An editor can make a link that shows one chart of a dashboard, and nothing
else, inside a frame on another site: a wiki, a status page, a blog post.

## Making a link

On a dashboard, open a tile's `•••` menu (or the enlarged tile) and choose
**Embed…**. Add a note for yourself, pick when the link ends, and make it. The
filters set on the dashboard when you open the dialog, such as a client or a
relay, can be fixed into the link, which is how a chart that needs one is shown. The link and an `<iframe>`
snippet are shown once. Only a hash of the link is kept, so it cannot be shown
again; make another if it is lost.

The dialog lists the links of that chart with when they were made, last opened
and when they end, and **Revoke** ends one. A revoked or expired link stops on
its next request, and so does a link whose chart leaves the dashboard or whose
dashboard is archived. Every wrong link answers the same `404`. A link that
stopped because its chart left the dashboard, or because the dashboard was
archived, works again if the chart returns or the dashboard is restored; a
revoked or expired link never does.

## What a link opens

- The chart it was made for, on the dashboard it was made for. A link for one
  tile opens no other tile, dashboard or page.
- For anyone holding it, signed in or not, even when the dashboard and its
  query are private. Treat the link like a password for that chart's data.
- The tile's title, note, type and look, and its rows. Never the query's SQL,
  the chart's steps or the rest of the dashboard.
- The chart with the filters the link was made with, else at the dashboard's
  defaults. The address cannot change them, so a link never shows the chart for
  other values. A chart that needs a filter with no default, and a link made
  without it, shows "needs a filter that is not set".
- Every column of the chart's output, including ones a table hides, and the
  tile's CSV download. Embed a chart whose output you are happy to publish.

The link is a page (`/embed/<link>`), not an API credential: it is rejected
everywhere else, and the data is read on the server while the page renders.
The page is not indexed and sends no referrer. It refreshes every minute while
visible, and callers are limited per address like any signed-out reader
(`CAIRN_READ_RATE_LIMIT`). The link sits in the address, so it also appears in
the access logs of any proxy in front of Cairn.

## Style, light and dark

A frame cannot see its host page's look, so the link says which to use. The
dialog sets it, or add it to the link yourself:

- `?style=editorial` or `?style=neubrutal` (the default, always light).
- `?theme=light`, `?theme=dark` or `?theme=system`, for the editorial style.
  `system`, the default, follows the visitor's browser or operating system.

The choice the visitor made inside Cairn is never used for an embed.

## Which sites may frame it

By default any site may. `CAIRN_EMBED_ORIGINS` (see
[Configuration](./configuration.md)) narrows that to a list of origins (use
`https` in production), for example
`https://wiki.example.org,https://*.example.org`, or turns framing off with
`none`. It becomes the `frame-ancestors` of `/embed/*` and nothing else: every
other page and route keeps `X-Frame-Options: DENY` and
`frame-ancestors 'none'`. A value with no valid origin in it also turns framing
off, so a typo never opens it. The dialog says which of these applies.

This only limits where a browser will show the frame. The link is what gives
access: anyone who has it can open the embed page directly, and the page has no
session and nothing to act on. With the default, a leaked link can be shown on
any site, and revoking it is the only way to stop that. List your sites if you
want a second barrier.

## Not yet

Read-only API tokens for scripts and other tools, and embedding a whole
dashboard, are separate work.
