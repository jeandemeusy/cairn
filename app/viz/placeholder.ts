import type { Encoding, Options, VisualizationType } from '@/lib/viz/config';
import { DAY, utcDay } from '@/lib/viz/range';

import type { Column } from './visualization';

/**
 * Made-up rows for a tile that has nothing to show until a filter is chosen:
 * the right columns and the right shape for its chart type, so the real chart
 * draws something that looks like data. It is shown blurred and labelled, and
 * is never offered for download or traced as a value.
 */

type Sample = { columns: Column[]; rows: unknown[][] };

const WORDS = ['alpha', 'bravo', 'cedar', 'delta', 'ember', 'flint', 'grove'];

/** A fixed pseudo-random number in [0, 1) from a string and an index. */
function noise(seed: string, at: number): number {
  let hash = 2166136261;
  for (const char of `${seed}:${at}`) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 10_000) / 10_000;
}

/** A gently rising, slightly noisy line, so different tiles do not look alike. */
function level(seed: string, at: number, count: number): number {
  const trend = 0.55 + 0.35 * (at / Math.max(1, count - 1));
  return Math.round(100 * (trend + 0.18 * (noise(seed, at) - 0.5)) * 12) / 10;
}

const temporal = (name: string) =>
  /(^|_)(day|date|time|period|week|month|hour|at)$|^(day|date|time|period|week|month)/i.test(
    name,
  );

const addressLike = (name: string) =>
  /address|node|client|relay|exit|safe|hash|account|payer|source|destination|redeemer/i.test(
    name,
  );

function address(seed: string, at: number): string {
  let out = '0x';
  for (let i = 0; i < 40; i += 1)
    out += Math.floor(noise(seed, at * 40 + i) * 16).toString(16);
  return out;
}

function days(count: number): string[] {
  const today = Math.floor(Date.now() / DAY) * DAY;
  return Array.from({ length: count }, (_, at) =>
    utcDay(new Date(today - (count - 1 - at) * DAY)),
  );
}

function figure(options: Options, seed: string): unknown {
  switch (options.format) {
    case 'percent':
      return 0.12 + 0.5 * noise(seed, 1);
    case 'gigabytes':
      return 120 + Math.round(300 * noise(seed, 2));
    case 'token':
      return `${1000 + Math.round(9000 * noise(seed, 3))}000000000000000000`;
    case 'decimal':
      return 1000 + Math.round(90_000 * noise(seed, 4)) / 100;
    default:
      return 1000 + Math.round(9000 * noise(seed, 5));
  }
}

export function placeholderData(
  type: VisualizationType,
  encoding: Encoding,
  options: Options,
): Sample {
  const yNames = encoding.y?.length ? encoding.y : ['value'];
  const seed = yNames[0];

  if (type === 'number') {
    const columns: Column[] = [{ name: yNames[0], type: 'float' }];
    const row: unknown[] = [figure(options, seed)];
    if (encoding.note) {
      columns.push({ name: encoding.note, type: 'text' });
      row.push('sample');
    }
    return { columns, rows: [row] };
  }

  if (type === 'heatmap' || type === 'cohort') {
    const rowName = encoding.row ?? 'row';
    const xName = encoding.x ?? 'x';
    const valueName = encoding.value ?? yNames[0];
    const xs = days(8);
    const rows: unknown[][] = [];
    for (let r = 0; r < 6; r += 1)
      for (let c = 0; c < xs.length; c += 1) {
        const decay = type === 'cohort' ? 1 - c / (xs.length + 1) : 1;
        rows.push([
          addressLike(rowName) ? address(rowName, r) : `${WORDS[r]} ${r + 1}`,
          type === 'cohort' ? c : xs[c],
          Math.round(100 * decay * (0.3 + 0.7 * noise(valueName, r * 9 + c))) /
            100,
        ]);
      }
    return {
      columns: [
        { name: rowName, type: 'text' },
        { name: xName, type: type === 'cohort' ? 'integer' : 'date' },
        { name: valueName, type: 'float' },
      ],
      rows,
    };
  }

  if (type === 'sankey') {
    const [from, to] = [encoding.x ?? 'from', encoding.row ?? 'to'];
    const name = (column: string, at: number) =>
      addressLike(column) ? address(column, at) : `${column} ${at + 1}`;
    return {
      columns: [
        { name: from, type: 'text' },
        { name: to, type: 'text' },
        { name: encoding.value ?? yNames[0], type: 'float' },
      ],
      rows: Array.from({ length: 12 }, (_, at) => [
        name(from, at % 4),
        name(to, at % 3),
        Math.round(100 * (0.2 + noise(from, at))),
      ]),
    };
  }

  if (type === 'share' || type === 'pie') {
    const xName = encoding.x ?? 'name';
    return {
      columns: [
        { name: xName, type: 'text' },
        { name: yNames[0], type: 'float' },
      ],
      rows: WORDS.slice(0, 5).map((word, at) => [
        addressLike(xName) ? address(xName, at) : word,
        Math.round(100 * (5 - at + noise(xName, at))),
      ]),
    };
  }

  if (type === 'table') {
    const names = options.columns?.length
      ? options.columns
      : [encoding.x, ...yNames, encoding.series].filter(
          (name): name is string => Boolean(name),
        );
    const shown = names.length > 1 ? names : ['name', 'value', 'share'];
    const columns: Column[] = shown.map((name) => ({
      name,
      type: temporal(name)
        ? 'timestamptz'
        : addressLike(name) || /name|title|label|status|kind/i.test(name)
          ? 'text'
          : 'float',
    }));
    const now = Date.now();
    const rows = Array.from({ length: 8 }, (_, at) =>
      columns.map((column) =>
        column.type === 'timestamptz'
          ? new Date(now - at * 3 * 3_600_000).toISOString()
          : column.type === 'text'
            ? addressLike(column.name)
              ? address(column.name, at)
              : `${WORDS[at % WORDS.length]} ${at + 1}`
            : Math.round(10_000 * noise(column.name, at)) / 10,
      ),
    );
    return { columns, rows };
  }

  // line, area, bar: one x, one or more y, optionally split into series.
  const xName = encoding.x ?? 'x';
  const isTime = temporal(xName);
  const count = 14;
  const xs = isTime
    ? days(count)
    : Array.from({ length: count }, (_, at) => `${WORDS[at % 7]} ${at + 1}`);
  const xType = isTime ? 'date' : 'text';
  if (encoding.series) {
    const names = WORDS.slice(0, 3);
    return {
      columns: [
        { name: xName, type: xType },
        { name: encoding.series, type: 'text' },
        { name: yNames[0], type: 'float' },
      ],
      rows: names.flatMap((name) =>
        xs.map((x, at) => [x, name, level(`${seed}${name}`, at, count)]),
      ),
    };
  }
  return {
    columns: [
      { name: xName, type: xType },
      ...yNames.map((name): Column => ({ name, type: 'float' })),
    ],
    rows: xs.map((x, at) => [
      x,
      ...yNames.map((name) => level(name, at, count)),
    ]),
  };
}
