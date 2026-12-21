import 'server-only';

/**
 * What a database role can do beyond what Cairn needs from it, and a cache
 * for the verdict. One module for every connection Cairn restricts by role —
 * data sources (lib/query/runner.ts) and the charts role (lib/db/charts.ts) —
 * so a probe added for one reaches the other.
 */

/** Anything that can run a query: a pool or one of its clients. */
export type Queryable = {
  query(text: string): Promise<{ rows: unknown[] }>;
};

export type RoleProblem = {
  text: string;
  /**
   * A plain write grant on a table, schema or database. The only kind the
   * unsafe override (CAIRN_UNSAFE_ALLOW_WRITABLE_ROLE) may waive: the rest
   * reaches past the read-only transaction.
   */
  waivable: boolean;
};

export type AuditOptions = {
  /**
   * Reading is fine. Without it any SELECT, including on a single column,
   * is a problem, and so is owning a relation or using a foreign-data wrapper.
   */
  allowRead: boolean;
  /**
   * The role must hold nothing but its own login: any role membership is a
   * problem, inherited or not (a NOINHERIT one can be entered with SET ROLE
   * or set_config('role', ...)).
   */
  confined: boolean;
};

const USER_RELATIONS = `
  c.relkind IN ('r', 'p', 'v', 'm', 'f')
  AND n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'information_schema'`;

/**
 * Describes every way the connected role could write or touch the server, and
 * with `allowRead: false` every way it could read. Empty when it cannot.
 *
 * Covers superuser; CREATE on the database and on any schema; INSERT, UPDATE,
 * DELETE or TRUNCATE on any relation outside the system catalogs; membership
 * in the predefined roles that write or reach the server; a role it can
 * switch to that could write (NOINHERIT memberships, which the privilege
 * functions do not follow); dblink and the file and large-object functions;
 * usable foreign servers. Reading everything (pg_read_all_data) cannot write
 * and is not a problem unless `allowRead` is off.
 */
export async function rolePrivilegeProblems(
  client: Queryable,
  options: AuditOptions,
): Promise<RoleProblem[]> {
  const { rows } = await client.query(`
    SELECT 'is a superuser' AS problem, false AS waivable
      FROM pg_roles WHERE rolname = current_user AND rolsuper
    UNION ALL
    SELECT 'can create in database ' || current_database(), true
      WHERE has_database_privilege(current_database(), 'CREATE')
    UNION ALL
    (SELECT 'can create in schema ' || nspname, true
       FROM pg_namespace
      WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema'
        AND has_schema_privilege(oid, 'CREATE')
      LIMIT 3)
    UNION ALL
    (SELECT 'can write to ' || n.nspname || '.' || c.relname, true
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE ${USER_RELATIONS}
        AND (has_table_privilege(c.oid, 'INSERT')
          OR has_table_privilege(c.oid, 'UPDATE')
          OR has_table_privilege(c.oid, 'DELETE')
          OR has_table_privilege(c.oid, 'TRUNCATE'))
      LIMIT 3)
    UNION ALL
    -- Roles it belongs to with powers beyond reading: writing anywhere, the
    -- server's files and programs, other sessions.
    (SELECT 'belongs to ' || r.rolname, false
       FROM pg_roles r
      WHERE r.rolname IN ('pg_write_all_data', 'pg_read_server_files',
                          'pg_write_server_files', 'pg_execute_server_program',
                          'pg_signal_backend', 'pg_database_owner')
        AND r.rolname <> current_user
        AND pg_has_role(current_user, r.oid, 'MEMBER')
      LIMIT 3)
    UNION ALL
    -- A role it can SET ROLE to without inheriting from it (NOINHERIT): the
    -- checks above see only what it inherits, a query can switch. Judged by
    -- what that role could do: write or create, or reach past the
    -- transaction (superuser, CREATEROLE, dblink, a foreign server).
    (SELECT 'can switch to role ' || r.rolname || ', which '
            || CASE WHEN r.rolsuper THEN 'is a superuser'
                    WHEN x.beyond THEN 'can reach past the read-only transaction'
                    ELSE 'can write or create' END,
            NOT x.beyond
       FROM pg_roles r
       CROSS JOIN LATERAL (
         SELECT r.rolsuper OR r.rolcreaterole
           OR EXISTS (
             SELECT 1 FROM pg_proc p
              WHERE p.proname IN ('dblink', 'dblink_exec', 'dblink_connect',
                                  'dblink_connect_u')
                AND has_function_privilege(r.oid, p.oid, 'EXECUTE'))
           OR EXISTS (
             SELECT 1 FROM pg_foreign_server f
              WHERE has_server_privilege(r.oid, f.oid, 'USAGE')) AS beyond
       ) x
      WHERE r.rolname <> current_user
        AND r.rolname NOT LIKE 'pg\\_%'
        AND pg_has_role(current_user, r.oid, 'MEMBER')
        AND (x.beyond
          OR has_database_privilege(r.oid, current_database(), 'CREATE')
          OR EXISTS (
            SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE ${USER_RELATIONS}
              AND (has_table_privilege(r.oid, c.oid, 'INSERT')
                OR has_table_privilege(r.oid, c.oid, 'UPDATE')
                OR has_table_privilege(r.oid, c.oid, 'DELETE')
                OR has_table_privilege(r.oid, c.oid, 'TRUNCATE'))))
      LIMIT 3)
    UNION ALL
    -- Functions that reach past the transaction or onto the server:
    -- dblink opens connections of its own, which READ ONLY does not bind;
    -- the file and large-object functions read or write the server's files.
    (SELECT 'can call ' || p.proname, false
       FROM pg_proc p
      WHERE p.proname IN ('dblink', 'dblink_exec', 'dblink_connect',
                          'dblink_connect_u', 'lo_import', 'lo_export',
                          'pg_read_file', 'pg_read_binary_file', 'pg_ls_dir')
        AND has_function_privilege(p.oid, 'EXECUTE')
        AND NOT EXISTS (
          SELECT 1 FROM pg_roles WHERE rolname = current_user AND rolsuper)
      LIMIT 3)
    UNION ALL
    (SELECT 'can use the foreign server ' || srvname
            || ', whose connections the read-only transaction does not bind',
            false
       FROM pg_foreign_server
      WHERE has_server_privilege(oid, 'USAGE')
      LIMIT 3)
    ${
      options.confined
        ? `UNION ALL
    -- Any membership, inherited or not: a NOINHERIT one is entered with
    -- SET ROLE or set_config('role', ...), after which every check above
    -- would have been about the wrong role.
    (SELECT 'belongs to role ' || r.rolname, false
       FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.roleid
      WHERE m.member = (SELECT oid FROM pg_roles WHERE rolname = current_user)
      LIMIT 3)`
        : ''
    }
    ${
      options.allowRead
        ? ''
        : `UNION ALL
    (SELECT 'owns ' || n.nspname || '.' || c.relname, false
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relowner = (SELECT oid FROM pg_roles WHERE rolname = current_user)
      LIMIT 3)
    UNION ALL
    -- Any column counts: a grant on one column reads it.
    (SELECT 'can read ' || n.nspname || '.' || c.relname, false
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE ${USER_RELATIONS}
        AND has_any_column_privilege(c.oid, 'SELECT')
      LIMIT 3)
    UNION ALL
    (SELECT 'can use the foreign-data wrapper ' || fdwname, false
       FROM pg_foreign_data_wrapper
      WHERE has_foreign_data_wrapper_privilege(oid, 'USAGE')
      LIMIT 1)`
    }
  `);
  return (rows as { problem: string; waivable: boolean }[]).map((row) => ({
    text: row.problem,
    waivable: row.waivable,
  }));
}

type Verdict = { at: number; value: unknown };
const verdicts = new Map<string, Verdict>();
const pending = new Map<string, Promise<unknown>>();
// Bumped by clearCachedChecks: a check that began before it must not write
// its answer back over what the caller meant to forget.
let generation = 0;

/**
 * `fn`'s answer for `key`, reused for `ttlMs`. Concurrent callers share one
 * evaluation; a failure is not remembered, so the next call tries again.
 */
export async function cachedCheck<T>(
  key: string,
  ttlMs: number,
  fn: () => Promise<T>,
): Promise<T> {
  const known = verdicts.get(key);
  if (known && Date.now() - known.at <= ttlMs) return known.value as T;
  let running = pending.get(key) as Promise<T> | undefined;
  if (!running) {
    const began = generation;
    const created: Promise<T> = fn()
      .then((value) => {
        if (generation === began) {
          verdicts.set(key, { at: Date.now(), value });
        }
        return value;
      })
      .finally(() => {
        if (pending.get(key) === created) pending.delete(key);
      });
    running = created;
    pending.set(key, running);
  }
  return running;
}

/** Forgets the remembered answers whose key starts with `prefix`. Tests only. */
export function clearCachedChecks(prefix = ''): void {
  generation += 1;
  for (const key of verdicts.keys()) {
    if (key.startsWith(prefix)) verdicts.delete(key);
  }
  for (const key of pending.keys()) {
    if (key.startsWith(prefix)) pending.delete(key);
  }
}
