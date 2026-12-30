import type { Encoding, Options } from '@/lib/viz/config';

import { asText } from '@/lib/viz/text';

import {
  formatCell,
  formatTime,
  formatValue,
  isTimeFormat,
  isTimeType,
  toNumber,
} from '../format';
import { index, type Column } from './columns';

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
): { figure: string; unit: string; note: string } {
  const at = index(columns, encoding.y?.[0] ?? columns[0]?.name);
  const noteAt = index(columns, encoding.note);
  const row = rows[0];
  // A moment reads as its day, large, with the time of day in the note: a
  // whole timestamp does not fit a tile's figure.
  const moment =
    row && at >= 0 && row[at] !== null && isTimeType(columns[at].type)
      ? new Date(asText(row[at]))
      : null;
  const chosen =
    moment && isTimeFormat(options.format)
      ? formatTime(row?.[at], columns[at].type, options.format)
      : null;
  const formatted =
    chosen !== null
      ? chosen
      : moment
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
    chosen === null &&
    moment &&
    columns[at].type !== 'date' &&
    !Number.isNaN(moment.getTime())
      ? `${TILE_TIME.format(moment)} UTC`
      : '',
    noteAt >= 0 && row
      ? formatCell(row[noteAt], columns[noteAt].type, noteFormat)
      : '',
    options.caption ?? '',
  ]
    .filter(Boolean)
    .join(' · ');
  // A missing value and a date have no unit.
  const measured =
    row && at >= 0 && row[at] !== null && row[at] !== undefined &&
    !isTimeType(columns[at].type) && formatted !== '—';
  if (!measured) return { figure: formatted, unit: '', note };
  // The format's own unit is drawn like a custom one, and comes before it.
  const [, figure, own = ''] =
    toNumber(row[at]) === null
      ? [formatted, formatted]
      : ((options.format === 'percent'
          ? /^(.*)(%)$/.exec(formatted)
          : options.format === 'gigabytes'
            ? /^(.*) ([KMG]B)$/.exec(formatted)
            : null) ?? [formatted, formatted]);
  return {
    figure,
    unit: [own, options.unit].filter(Boolean).join(' '),
    note,
  };
}

/** The unit as written after its figure: a percent sign sits against it. */
export function unitSuffix(unit: string): string {
  return !unit || unit.startsWith('%') ? unit : ` ${unit}`;
}

/** Beside the figure it would leave a narrow tile no room for the number. */
export function hasLongUnit(unit: string): boolean {
  return unit.length > 10;
}

/**
 * The length a figure is sized by, in characters of the figure's own size: the
 * unit is drawn at half of it, counted a little over for wide capitals. A long
 * unit has its own line, so it takes nothing from the figure.
 */
export function figureChars(figure: string, unit: string): number {
  return Math.max(
    figure.length +
      (hasLongUnit(unit) ? 0 : unitSuffix(unit).length * 0.55),
    1,
  );
}
