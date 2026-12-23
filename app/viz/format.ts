import { TIME_FORMATS, type Format, type TimeFormat } from '@/lib/viz/config';

import { DECIMAL, INTEGER, formatDay, volume } from '../chart-theme';
import { asText } from '@/lib/viz/text';

/** Abbreviate automatic hex identifiers, while honoring explicit text formats. */
export function formatTableText(
  value: string,
  display?: { text?: boolean; condensed?: boolean },
): string {
  const address = /^0x[0-9a-f]{40,}$/i.test(value);
  const condensed = display?.condensed ?? (address && !display?.text);
  return condensed && value.length > 12
    ? `${value.slice(0, 6)}…${value.slice(-4)}`
    : value;
}

/**
 * How a value reads on a chart, a tile or in a table cell.
 *
 * Values arrive in their JSON form — 64-bit integers and numerics as decimal
 * strings, bytes as 0x-hex, dates as `YYYY-MM-DD` — so everything here starts
 * from that.
 */

const COMPACT = new Intl.NumberFormat('en', {
  notation: 'compact',
  maximumFractionDigits: 1,
});
const PERCENT = new Intl.NumberFormat('en', {
  style: 'percent',
  maximumFractionDigits: 1,
});
const SMALL_DECIMAL = new Intl.NumberFormat('en', {
  notation: 'scientific',
  maximumSignificantDigits: 3,
});
const DATE_TIME = new Intl.DateTimeFormat('en', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'UTC',
});

const TIME_STYLES: Record<
  Exclude<TimeFormat, 'iso'>,
  Intl.DateTimeFormatOptions
> = {
  date: { day: 'numeric', month: 'short', year: 'numeric' },
  datetime: {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  },
  seconds: {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  },
  time: { hour: '2-digit', minute: '2-digit' },
  month: { month: 'short', year: 'numeric' },
};
const TIMES = new Map(
  Object.entries(TIME_STYLES).map(([name, style]) => [
    name,
    new Intl.DateTimeFormat('en', {
      ...style,
      hourCycle: 'h23',
      timeZone: 'UTC',
    }),
  ]),
);

export function isTimeType(type: string | undefined): boolean {
  return type === 'date' || type === 'timestamptz' || type === 'timestamp';
}

export function isTimeFormat(format: string | undefined): format is TimeFormat {
  return (TIME_FORMATS as readonly string[]).includes(format ?? '');
}

/** A date or time in a chosen format, in UTC; null when it is not one. */
export function formatTime(
  value: unknown,
  type: string | undefined,
  format: TimeFormat,
): string | null {
  if (value === null || value === undefined || value === '') return null;
  // A linear axis positions its points by epoch milliseconds.
  const time = new Date(typeof value === 'number' ? value : asText(value));
  if (Number.isNaN(time.getTime())) return null;
  if (format !== 'iso') return TIMES.get(format)?.format(time) ?? null;
  const [day, clock] = time.toISOString().split('T');
  return type === 'date' ? day : `${day} ${clock.slice(0, 8)}`;
}

/**
 * A written date cut so its month and short numbers (at odd places) can each be
 * given a fixed width, and line up from row to row.
 */
export function timeParts(text: string): string[] {
  return text.split(/(\b[A-Z][a-z]{2}\b|\b\d{1,2}\b)/);
}

/**
 * A cell by its column's type: a time format only applies to a time, and a
 * number format never to one, which would leave it as raw text.
 */
export function formatCell(
  value: unknown,
  type: string | undefined,
  format: Format | undefined,
): string {
  if (isTimeType(type) || isTimeFormat(format) || !format)
    return formatCategory(value, type, format);
  return formatValue(value, format);
}

export function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * Keep small non-zero values distinct from zero instead of rounding them away.
 * Scientific notation makes the magnitude readable without an unbounded tail of
 * zeroes, while the usual decimal formatting remains the default elsewhere.
 */
function decimal(value: number): string {
  return small(value) ? SMALL_DECIMAL.format(value) : DECIMAL.format(value);
}

/** A non-zero value too small for two decimals to show. */
function small(value: number): boolean {
  return value !== 0 && Math.abs(value) < 0.01;
}

/** A share, with a non-zero one below a tenth of a percent kept off zero. */
function percent(value: number): string {
  if (value !== 0 && Math.abs(value) < 0.001) {
    return value > 0 ? '<0.1%' : '>-0.1%';
  }
  return PERCENT.format(value);
}

/** 18-decimal token amounts from a wei string, without losing digits first. */
function token(value: unknown): string {
  try {
    const wei = BigInt(String(value).split('.')[0]);
    const whole = wei / 10n ** 18n;
    const fraction = Number(wei % 10n ** 18n) / 1e18;
    return decimal(Number(whole) + fraction);
  } catch {
    return asText(value);
  }
}

export function formatValue(
  value: unknown,
  format: Format | undefined,
): string {
  if (value === null || value === undefined) return '—';
  const number = toNumber(value);
  switch (format) {
    case 'compact':
      if (number === null) return asText(value);
      return small(number)
        ? SMALL_DECIMAL.format(number)
        : COMPACT.format(number);
    case 'decimal':
      return number === null ? asText(value) : decimal(number);
    case 'percent':
      return number === null ? asText(value) : percent(number);
    case 'gigabytes':
      return volume(number);
    case 'token':
      return token(value);
    case 'number':
    default:
      if (number === null) return String(value as string);
      return Number.isInteger(number)
        ? INTEGER.format(number)
        : decimal(number);
  }
}

/** Axis and label text for a category: dates shortened, long hex clipped. */
export function formatCategory(
  value: unknown,
  type?: string,
  format?: Format,
): string {
  if (value === null || value === undefined) return '—';
  if (isTimeType(type) && isTimeFormat(format)) {
    const text = formatTime(value, type, format);
    if (text !== null) return text;
  }
  // A linear time axis positions points by epoch milliseconds.
  if (
    typeof value === 'number' &&
    (type === 'date' || type === 'timestamptz' || type === 'timestamp')
  ) {
    const iso = new Date(value).toISOString();
    value = type === 'date' ? iso.slice(0, 10) : iso;
  }
  const text = String(value as string);
  if (type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(text))
    return formatDay(text);
  if (
    (type === 'timestamptz' || type === 'timestamp') &&
    !Number.isNaN(Date.parse(text))
  ) {
    return DATE_TIME.format(new Date(text));
  }
  if (/^0x[0-9a-f]{16,}$/i.test(text))
    return `${text.slice(0, 6)}…${text.slice(-4)}`;
  // Whole numbers on an axis, block numbers say, read better grouped.
  if ((type === 'bigint' || type === 'integer') && /^-?\d+$/.test(text))
    return INTEGER.format(Number(text));
  return text;
}
