import { badRequest } from '../api/errors';
import {
  PG_TYPE,
  SYSTEM_PARAMETERS,
  coerce,
  isSystemParameter,
  type BindValue,
  type ParameterDefinition,
  type SystemParameter,
} from './params';
import { isRelation, segments } from './scan';
import { expandEventTopics, type Edit } from './event-topic';
import { placed, type Origin } from './origin';

export { isRelation };

/**
 * Turns a saved query's template into one parameterized statement.
 *
 * The template language is deliberately small:
 *
 *   {{name}}               a declared parameter, bound as $n::<type>
 *   {{source}}             the id of the data source the run reads (also
 *                          written {{network}})
 *   {{list:name}}          a list an editor keeps under Manage → Lists, for
 *                          the data source the run reads, as an array of the
 *                          list's type (`{{exits}}` is `{{list:exits}}`)
 *   {{list:name:values}}   the same values array (explicit form)
 *   {{list:name:names}}    labels aligned with the values array
 *   event_topic('Event(type,...)')  Ethereum event signature as 32 bytes
 *   {{> slug}}             another saved query of kind `fragment`, inlined as a
 *                          parenthesized subquery: `FROM {{> clients}} AS c`
 *                          or `WITH c AS {{> clients}}`
 *   {{> slug(a, b)}}       a fragment with arguments. A fragment that is an
 *                          expression rather than a query stands in for a
 *                          value: `{{> hex(r.payer)}}`, `{{> uint256(balance)}}`.
 *                          Named arguments work too: `{{> f(value => x)}}`.
 *   {{$name}}              inside a fragment, one of its arguments, in the
 *   {{$name = default}}    order they first appear; the default is used when
 *                          a call leaves it out, or the fragment runs alone
 *
 * Placeholders are only recognized in code, never inside strings or comments.
 * Raw positional parameters ($1) and a second statement are rejected here, with
 * a message, before the database would reject them less helpfully.
 */

export type FragmentSource = {
  slug: string;
  versionId: string;
  sql: string;
  parameters: ParameterDefinition[];
  /** Set when the fragment is stored: refreshed on this interval, in seconds. */
  refreshSeconds?: number | null;
};

/** The table a stored fragment's rows are read from, as a ready relation. */
export type StoredFragment = {
  /** `schema.table`, built from names this application generated. */
  relation: string;
  /** When the stored rows were last refreshed; a dependent's input. */
  finishedAt: string;
};

export type CompileOptions = {
  /**
   * Looks up the stored rows of a fragment on the data source this statement
   * is for. A fragment it answers for is read from its table rather than
   * inlined; null keeps it inlined.
   */
  stored?: (fragment: {
    slug: string;
    versionId: string;
  }) => StoredFragment | null;
};

export type ResolveFragment = (slug: string) => Promise<FragmentSource | null>;

type Slot =
  | { kind: 'user'; name: string }
  | { kind: 'system'; name: SystemParameter }
  | { kind: 'list'; name: string }
  | { kind: 'list-label'; name: string };

/** What a list holds, and so the array type it binds as. */
export type ListType = 'text' | 'number' | 'bytes';

const LIST_CAST: Record<ListType, string> = {
  text: 'text[]',
  number: 'numeric[]',
  bytes: 'bytea[]',
};

/** A list's type, or null when there is no list of that name. */
export type ResolveList = (name: string) => Promise<ListType | null>;

export type Compiled = {
  /** The statement, with $n placeholders. */
  text: string;
  /** What each $n is bound to, in order. */
  slots: Slot[];
  /** Every declared parameter in scope — the query's own and its fragments'. */
  parameters: ParameterDefinition[];
  /** The declared parameters the statement actually uses. */
  used: string[];
  system: SystemParameter[];
  /** The lists the statement reads. */
  lists: string[];
  /** Lists whose labels are read as well as their values. */
  labeledLists: string[];
  /** Fragments inlined, outermost first, each with the version that was used. */
  fragments: Array<{ slug: string; versionId: string }>;
  /**
   * Fragments that could be read from a stored table: scheduled, called
   * without arguments. Whether one is, depends on the data source.
   */
  storable: Array<{ slug: string; versionId: string }>;
  /** Fragments read from their stored table instead of being inlined. */
  stored: Array<{ slug: string; versionId: string; finishedAt: string }>;
  /** Where each stretch of the statement comes from, in order. */
  origins: Origin[];
};

const MAX_FRAGMENT_DEPTH = 8;
const FRAGMENT = /^>\s*([a-z0-9][a-z0-9-]{0,79})\s*(?:\(([\s\S]*)\))?$/;
const ARGUMENT = /^\$([a-z_][a-z0-9_]{0,62})(?:\s*=\s*([\s\S]+))?$/;
const LIST = /^list:([a-z_][a-z0-9_]{0,62})(?::(values|names))?$/;
const NAME = /^[a-z_][a-z0-9_]{0,62}$/;

type Placeholder = { start: number; end: number; inner: string };

/**
 * Finds placeholders and enforces the single-statement and no-$n rules. What
 * breaks one goes through `at`, with its offset.
 */
function analyse(
  sql: string,
  where: string,
  at: (error: unknown, offset: number) => unknown = (error) => error,
): {
  placeholders: Placeholder[];
  trailing: number[];
} {
  const code: boolean[] = [];
  for (const segment of segments(sql)) {
    for (let index = 0; index < segment.text.length; index += 1) {
      code.push(segment.code);
    }
  }

  const placeholders: Placeholder[] = [];
  const semicolons: number[] = [];
  let index = 0;
  while (index < sql.length) {
    if (!code[index]) {
      index += 1;
      continue;
    }
    if (sql.startsWith('{{', index)) {
      let close = index + 2;
      while (
        close < sql.length &&
        !(code[close] && sql.startsWith('}}', close))
      ) {
        close += 1;
      }
      if (close >= sql.length) {
        throw at(badRequest(`${where}: unclosed {{`), index);
      }
      placeholders.push({
        start: index,
        end: close + 2,
        inner: sql.slice(index + 2, close).trim(),
      });
      index = close + 2;
      continue;
    }
    const char = sql[index];
    if (char === '$' && /\d/.test(sql[index + 1] ?? '')) {
      throw at(
        badRequest(
          `${where}: positional parameters like $1 are not allowed; declare a parameter and write {{name}}`,
        ),
        index,
      );
    }
    if (char === ';') semicolons.push(index);
    index += 1;
  }

  // A semicolon is only allowed as the very last thing in the code.
  for (const position of semicolons) {
    for (let after = position + 1; after < sql.length; after += 1) {
      if (code[after] && !/[\s;]/.test(sql[after])) {
        throw at(
          badRequest(`${where}: only a single statement is allowed`),
          after,
        );
      }
    }
  }
  return { placeholders, trailing: semicolons };
}

/**
 * A fragment's arguments, in the order they first appear, with their
 * defaults. Empty for SQL that cannot be read (it fails elsewhere).
 */
export function fragmentArguments(
  sql: string,
): Array<{ name: string; default?: string }> {
  let placeholders: Placeholder[];
  try {
    placeholders = analyse(sql, 'Fragment').placeholders;
  } catch {
    return [];
  }
  const out: Array<{ name: string; default?: string }> = [];
  for (const placeholder of placeholders) {
    // An argument passed straight on to a nested fragment: `{{> f($x)}}`.
    const call = FRAGMENT.exec(placeholder.inner)?.[2];
    if (call && !call.includes('{{')) {
      for (const forwarded of call.matchAll(
        /(?:^|,|=>)\s*\$([a-z_][a-z0-9_]*)\s*(?=,|$)/g,
      )) {
        if (!out.some((entry) => entry.name === forwarded[1]))
          out.push({ name: forwarded[1] });
      }
      continue;
    }
    const match = ARGUMENT.exec(placeholder.inner);
    if (!match) continue;
    const known = out.find((entry) => entry.name === match[1]);
    if (!known) {
      out.push({
        name: match[1],
        ...(match[2] ? { default: match[2].trim() } : {}),
      });
    } else if (match[2] && known.default === undefined) {
      known.default = match[2].trim();
    }
  }
  return out;
}

/** Splits `a, f(b, c), 'd,e'` at its top-level commas. */
function splitArguments(text: string, where: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let current = '';
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      current += char;
      if (char === quote) {
        if (text[index + 1] === quote) {
          current += text[index + 1];
          index += 1;
        } else quote = null;
      }
      continue;
    }
    if (char === "'" || char === '"') quote = char;
    else if (char === '(' || char === '[') depth += 1;
    else if (char === ')' || char === ']') depth -= 1;
    if (char === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
      continue;
    }
    current += char;
  }
  if (quote || depth !== 0) {
    throw badRequest(
      `${where}: unbalanced quotes or brackets in the arguments`,
    );
  }
  if (current.trim() || parts.length) parts.push(current.trim());
  if (parts.some((part) => !part)) {
    throw badRequest(`${where}: an argument is empty`);
  }
  return parts;
}

export async function compile(
  sql: string,
  definitions: ParameterDefinition[],
  resolveFragment: ResolveFragment,
  resolveList: ResolveList = async () => 'text',
  options: CompileOptions = {},
): Promise<Compiled> {
  const slots: Slot[] = [];
  const slotIndex = new Map<string, number>();
  const scope = new Map<string, ParameterDefinition>();
  const used = new Set<string>();
  const system = new Set<SystemParameter>();
  const fragments: Compiled['fragments'] = [];
  const storable: Compiled['storable'] = [];
  const stored: Compiled['stored'] = [];
  const lists = new Set<string>();
  const labeledLists = new Set<string>();

  const slot = (key: string, value: Slot): number => {
    let position = slotIndex.get(key);
    if (position === undefined) {
      slots.push(value);
      position = slots.length;
      slotIndex.set(key, position);
    }
    return position;
  };

  /**
   * `args` holds the arguments a fragment was called with, already in SQL;
   * null for the query itself, where an argument takes its default or NULL
   * — which is what previewing an expression fragment alone shows.
   */
  const expand = async (
    text: string,
    where: string,
    stack: string[],
    args: Map<string, string> | null,
  ): Promise<{ text: string; origins: Origin[] }> => {
    const written = text;
    const slugHere = stack.at(-1) ?? null;
    const edits: Edit[] = [];
    text = expandEventTopics(text, edits);
    // An offset of the text being expanded, in the text as written.
    const source = (offset: number) => {
      const edit = edits.findLast((entry) => entry.at <= offset);
      if (!edit) return offset;
      return offset < edit.end ? edit.from : edit.to + offset - edit.end;
    };
    const at = (error: unknown, offset: number) =>
      placed(error, written, source(offset), slugHere);
    const { placeholders, trailing } = analyse(text, where, at);
    const origins: Origin[] = [];
    let out = '';
    let cursor = 0;
    const blank = new Set(trailing);
    const copy = (until: number) => {
      const from = (offset: number, exact: boolean) =>
        origins.push({
          at: out.length + offset - cursor,
          source: source(offset),
          exact,
        });
      if (until > cursor) from(cursor, true);
      for (const edit of edits) {
        if (edit.at < cursor || edit.at >= until) continue;
        from(edit.at, false);
        if (edit.end < until) from(edit.end, true);
      }
      for (let index = cursor; index < until; index += 1) {
        out += blank.has(index) ? ' ' : text[index];
      }
      cursor = until;
    };

    const substitute = async (placeholder: Placeholder): Promise<void> => {
      const { inner } = placeholder;

      if (
        inner.startsWith('>') &&
        text.slice(placeholder.start + 2, placeholder.end).includes('{{')
      ) {
        throw badRequest(
          `${where}: an argument to a fragment cannot contain a placeholder; pass $name to forward one of your own`,
        );
      }
      const fragment = FRAGMENT.exec(inner);
      if (fragment) {
        const slug = fragment[1];
        if (stack.includes(slug)) {
          throw badRequest(`Fragment cycle: ${[...stack, slug].join(' → ')}`);
        }
        if (stack.length >= MAX_FRAGMENT_DEPTH) {
          throw badRequest(`Fragments nest deeper than ${MAX_FRAGMENT_DEPTH}`);
        }
        const called = await resolveFragment(slug);
        if (!called) throw badRequest(`Unknown fragment: ${slug}`);
        fragments.push({ slug, versionId: called.versionId });
        const declared = fragmentArguments(called.sql);
        const given = new Map<string, string>();
        const call = fragment[2]?.trim();
        // A scheduled fragment that is a plain query can stand for its stored
        // rows; one with arguments or parameters depends on the call.
        if (
          called.refreshSeconds != null &&
          !call &&
          !declared.length &&
          !called.parameters.length
        ) {
          const identity = { slug, versionId: called.versionId };
          if (!storable.some((entry) => entry.versionId === identity.versionId)) {
            storable.push(identity);
          }
          const hit = options.stored?.(identity);
          if (hit) {
            stored.push({ ...identity, finishedAt: hit.finishedAt });
            out += `(SELECT * FROM ${hit.relation})`;
            return;
          }
        }
        if (call) {
          if (call.includes('{{')) {
            throw badRequest(
              `${where}: an argument to ${slug} cannot contain a placeholder; pass $name to forward one of your own`,
            );
          }
          const parts = splitArguments(call, `${where}, ${slug}()`);
          parts.forEach((part, position) => {
            const named = /^([a-z_][a-z0-9_]*)\s*=>\s*([\s\S]+)$/.exec(part);
            const name = named ? named[1] : declared[position]?.name;
            if (!name || !declared.some((entry) => entry.name === name)) {
              throw badRequest(
                named
                  ? `${slug} has no argument "${named[1]}"; it takes ${declared.map((entry) => entry.name).join(', ') || 'none'}`
                  : `${slug} takes ${declared.length} argument${declared.length === 1 ? '' : 's'}, given ${parts.length}`,
              );
            }
            let value = (named ? named[2] : part).trim();
            // `$name` forwards an argument of the fragment being expanded.
            const forwarded = /^\$([a-z_][a-z0-9_]*)$/.exec(value);
            if (forwarded) {
              // Run alone, a fragment's own arguments are empty.
              const outer = args === null ? 'NULL' : args.get(forwarded[1]);
              if (outer === undefined) {
                throw badRequest(
                  `${where}: no argument $${forwarded[1]} to pass on`,
                );
              }
              value = outer;
            }
            given.set(name, value);
          });
        }
        // A fragment's own declarations apply unless the query declares the
        // same name itself, in which case the query's definition wins.
        for (const definition of called.parameters) {
          if (!scope.has(definition.name))
            scope.set(definition.name, definition);
        }
        const body = await expand(
          called.sql,
          `Fragment ${slug}`,
          [...stack, slug],
          given,
        );
        out += '(\n';
        for (const origin of body.origins)
          origins.push({
            at: out.length + origin.at,
            source: source(placeholder.start),
            exact: false,
            fragment: origin.fragment ?? {
              slug,
              sql: called.sql,
              source: origin.source,
              exact: origin.exact,
            },
          });
        out += body.text;
        origins.push({
          at: out.length,
          source: source(placeholder.start),
          exact: false,
        });
        out += '\n)';
        return;
      }

      const argument = ARGUMENT.exec(inner);
      if (argument) {
        const [, name, fallback] = argument;
        const value =
          args?.get(name) ??
          (fallback !== undefined || args === null
            ? (fallback?.trim() ?? 'NULL')
            : undefined);
        if (value === undefined) {
          throw badRequest(`${where} needs an argument "${name}"`);
        }
        out += `(${value})`;
        return;
      }

      // `{{exits}}`, from before lists, is the list of that name.
      const list = LIST.exec(inner) ?? (inner === 'exits' ? [inner, 'exits'] : null);
      if (list) {
        const name = list[1];
        const type = await resolveList(name);
        if (!type) {
          throw badRequest(
            `${where}: there is no list "${name}"; add it under Manage → Lists`,
          );
        }
        lists.add(name);
        if (list[2] === 'names') {
          labeledLists.add(name);
          const labels = slot(`list-label:${name}`, { kind: 'list-label', name });
          out += `$${labels}::text[]`;
        } else {
          const position = slot(`list:${name}`, { kind: 'list', name });
          out += `$${position}::${LIST_CAST[type]}`;
        }
        return;
      }

      if (NAME.test(inner)) {
        if (isSystemParameter(inner)) {
          system.add(inner);
          const position = slot(`system:${inner}`, {
            kind: 'system',
            name: inner,
          });
          out += `$${position}::${SYSTEM_PARAMETERS[inner]}`;
          return;
        }
        // Resolved after expansion, once every fragment's declarations are in
        // scope; the cast is filled in then.
        used.add(inner);
        const position = slot(`user:${inner}`, { kind: 'user', name: inner });
        out += `$${position}::\u0000${inner}\u0000`;
        return;
      }

      throw badRequest(`${where}: unrecognized placeholder {{${inner}}}`);
    };

    for (const placeholder of placeholders) {
      copy(placeholder.start);
      cursor = placeholder.end;
      origins.push({
        at: out.length,
        source: source(placeholder.start),
        exact: false,
      });
      try {
        await substitute(placeholder);
      } catch (error) {
        throw at(error, placeholder.start);
      }
    }
    copy(text.length);
    const trimmed = out.trim();
    return {
      text: trimmed,
      origins: shifted(origins, out.indexOf(trimmed)),
    };
  };

  for (const definition of definitions) scope.set(definition.name, definition);
  let { text, origins } = await expand(sql, 'Query', [], null);
  // An expression fragment run on its own: one value.
  if (!isRelation(text)) {
    const head = 'SELECT (';
    text = `${head}${text}) AS value`;
    origins = shifted(origins, -head.length);
  }

  for (const name of used) {
    const definition = scope.get(name);
    if (!definition) {
      const origin = origins.findLast(
        (entry) => entry.at <= text.indexOf(`\u0000${name}\u0000`),
      );
      const error = badRequest(
        `Parameter "${name}" is used but not declared; add it to the query's parameters`,
      );
      if (!origin) throw error;
      const { fragment } = origin;
      throw placed(
        fragment
          ? placed(error, fragment.sql, fragment.source, fragment.slug)
          : error,
        sql,
        origin.source,
        null,
      );
    }
  }
  // Each cast is filled in, and what follows it moves by the difference.
  let read = 0;
  let next = 0;
  let filled = '';
  text.split('\u0000').forEach((part, at) => {
    // Every other part is a name between two marks.
    const cast = at % 2 ? PG_TYPE[scope.get(part)!.type] : part;
    const end = read + part.length + 1;
    for (; next < origins.length && origins[next].at < end; next += 1)
      origins[next].at += filled.length - read;
    read = end;
    filled += cast;
  });
  text = filled;

  return {
    text,
    slots,
    parameters: [...scope.values()],
    used: [...used],
    system: [...system],
    lists: [...lists],
    labeledLists: [...labeledLists],
    fragments,
    storable,
    stored,
    origins,
  };
}

/** The same origins once the first `by` characters are gone from the text. */
function shifted(origins: Origin[], by: number): Origin[] {
  return origins.map((origin) => {
    const cut = Math.max(0, by - origin.at);
    const { fragment } = origin;
    return {
      ...origin,
      at: Math.max(0, origin.at - by),
      source: origin.source + (origin.exact ? cut : 0),
      ...(fragment
        ? {
            fragment: {
              ...fragment,
              source: fragment.source + (fragment.exact ? cut : 0),
            },
          }
        : {}),
    };
  });
}

export type SystemValues = {
  network: string;
  /** Where an incremental refresh of a stored fragment starts; 0 otherwise. */
  sinceBlock?: number;
  /** Each list the statement reads, as its values for this data source. */
  lists?: Record<string, BindValue>;
  listLabels?: Record<string, BindValue>;
};

/**
 * Resolves every declared parameter to a value — supplied, else the default —
 * and lays out the bind values in slot order.
 *
 * `resolved` holds the user parameters only: it is what identifies a result, so
 * two runs with the same values share one, while system values are accounted
 * for separately (see the inputs hash).
 */
export function bind(
  compiled: Compiled,
  supplied: Record<string, unknown>,
  systemValues: SystemValues,
): { values: BindValue[]; resolved: Record<string, BindValue> } {
  const resolved: Record<string, BindValue> = {};
  for (const name of Object.keys(supplied)) {
    if (!compiled.parameters.some((definition) => definition.name === name)) {
      throw badRequest(`Unknown parameter "${name}"`);
    }
  }
  for (const definition of compiled.parameters) {
    if (!compiled.used.includes(definition.name)) continue;
    const raw = supplied[definition.name] ?? definition.default;
    if (raw === undefined || raw === null) {
      throw badRequest(`Parameter "${definition.name}" needs a value`);
    }
    resolved[definition.name] = coerce(definition, raw);
  }

  const values = compiled.slots.map((slot): BindValue => {
    switch (slot.kind) {
      case 'user':
        return resolved[slot.name];
      case 'system':
        return slot.name === 'since_block'
          ? (systemValues.sinceBlock ?? 0)
          : systemValues.network;
      case 'list': {
        const value = systemValues.lists?.[slot.name];
        if (value === undefined) {
          throw new Error(
            `list ${slot.name} was not resolved for a query that uses it`,
          );
        }
        return value;
      }
      case 'list-label': {
        const value = systemValues.listLabels?.[slot.name];
        if (value === undefined) throw new Error(`labels for list ${slot.name} were not resolved`);
        return value;
      }
    }
  });
  return { values, resolved };
}
