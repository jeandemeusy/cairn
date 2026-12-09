-- The data sources a query may run on, when an editor has said so.
--
-- NULL leaves it to the dashboards that show the query, as before: a query runs
-- on the sources they offer. A list is authoritative: the query is scheduled,
-- run by hand, judged and charted on those sources and no others, whatever a
-- dashboard offers. Names that are not configured here are ignored.

ALTER TABLE queries ADD COLUMN networks text[];
