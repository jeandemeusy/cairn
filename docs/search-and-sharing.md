# Search, lineage, guide and sharing

Finding things, seeing what reads what, and deciding who a link opens for.

Cmd/Ctrl+K searches dashboards, queries, charts, fragments, tables and the
guide. **Settings → Lineage** shows one item at a time: what it is made from on
its left, back to the tables, and what uses it on its right, up to the
dashboards. With nothing picked it lists the dashboards, what several of them
share and what nothing uses. Both read
`GET /api/v1/lineage` (tables for editors only, matched by name in each query's
own SQL). `/guide` explains the model, with a FAQ, and the **?** beside the
main controls links to its sections. **Share** on a dashboard or query gives
its link and sets who it opens for — editors only (private), anyone with the
link (unlisted) or everyone (public). The Editorial style follows the system's
light or dark setting, or a Light / Dark / System switch in the sidebar.
