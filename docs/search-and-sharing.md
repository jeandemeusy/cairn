# Search, lineage, guide and sharing

Finding things, seeing what reads what, and deciding who a link opens for.

Cmd/Ctrl+K searches dashboards, queries, charts, fragments, tables and the
guide. `/lineage` lays out tables → fragments → queries → charts → dashboards
and lights up what an item reads and what reads it; both read
`GET /api/v1/lineage` (tables for editors only, matched by name in each query's
own SQL). `/guide` explains the model, with a FAQ, and the **?** beside the
main controls links to its sections. **Share** on a dashboard or query gives
its link and sets who it opens for — editors only (private), anyone with the
link (unlisted) or everyone (public). The Editorial style follows the system's
light or dark setting, or a Light / Dark / System switch in the sidebar.
