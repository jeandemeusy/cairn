import type { Encoding, Options } from '@/lib/viz/config';

import { asText } from '@/lib/viz/text';

import { formatCategory, formatValue } from '../format';
import { index, type Column } from './shared';

/** The figure of a number tile: the first row of y[0], formatted. */
const TILE_DAY = new Intl.DateTimeFormat('en', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const TILE_TIME = new Intl.DateTimeFormat('en', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'UTC',
});

export function numberFigure(
  encoding: Encoding,
  options: Options,
  columns: Column[],
  rows: unknown[][],
): { figure: string; note: string } {
  const at = index(columns, encoding.y?.[0] ?? columns[0]?.name);
  const noteAt = index(columns, encoding.note);
  const row = rows[0];
  const temporal = (column: Column | undefined) =>
    column !== undefined &&
    ['date', 'timestamp', 'timestamptz'].includes(column.type);
  // A moment reads as its day, large, with the time of day in the note: a
  // whole timestamp does not fit a tile's figure.
  const moment =
    row && at >= 0 && row[at] !== null && temporal(columns[at])
      ? new Date(asText(row[at]))
      : null;
  const figure = moment
    ? Number.isNaN(moment.getTime())
      ? asText(row?.[at])
      : TILE_DAY.format(moment)
    : row && at >= 0
      ? formatValue(row[at], options.format)
      : '—';
  const noteFormat = encoding.note
    ? options.formats?.[encoding.note]
    : undefined;
  const note = [
    moment && columns[at].type !== 'date' && !Number.isNaN(moment.getTime())
      ? `${TILE_TIME.format(moment)} UTC`
      : '',
    noteAt >= 0 && row
      ? noteFormat
        ? formatValue(row[noteAt], noteFormat)
        : formatCategory(row[noteAt], columns[noteAt].type)
      : '',
    options.caption ?? '',
  ]
    .filter(Boolean)
    .join(' · ');
  return { figure, note };
}
