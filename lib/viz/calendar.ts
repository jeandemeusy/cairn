/**
 * The date arithmetic behind the dashboard's date picker. Days are
 * `YYYY-MM-DD` strings and everything is UTC, so a picked day means the same
 * to every viewer.
 */

const DAY = 86_400_000;
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

const pad = (value: number) => String(value).padStart(4, '0');

function toDate(day: string): Date {
  return new Date(`${day}T00:00:00Z`);
}

/** The year, month (0 to 11) and day of the month of a day. */
export function partsOf(day: string): {
  year: number;
  month: number;
  date: number;
} {
  const [year, month, date] = day.split('-').map(Number);
  return { year, month: month - 1, date };
}

export function daysInMonth(year: number, month: number): number {
  // Day 0 of the next month is the last day of this one.
  return new Date(new Date(0).setUTCFullYear(year, month + 1, 0)).getUTCDate();
}

export function addDays(day: string, amount: number): string {
  return new Date(toDate(day).getTime() + amount * DAY)
    .toISOString()
    .slice(0, 10);
}

/** The same day of another month, or that month's last day when it is shorter. */
export function addMonths(day: string, amount: number): string {
  const { year, month, date } = partsOf(day);
  const index = year * 12 + month + amount;
  const y = Math.floor(index / 12);
  const m = index - y * 12;
  return `${pad(y)}-${String(m + 1).padStart(2, '0')}-${String(
    Math.min(date, daysInMonth(y, m)),
  ).padStart(2, '0')}`;
}

export function clampDay(day: string, min?: string, max?: string): string {
  if (min && day < min) return min;
  if (max && day > max) return max;
  return day;
}

/** Whether a day lies outside the `min` and `max` the picker allows. */
export function isDisabled(day: string, min?: string, max?: string): boolean {
  return (min !== undefined && day < min) || (max !== undefined && day > max);
}

/**
 * An end day as it is stored: today means the same as no end ("up to today"),
 * so it is the empty string.
 */
export function endOrEmpty(day: string, today: string): string {
  return day >= today ? '' : day;
}

export type Cell = { day: string; inMonth: boolean };

/** The weeks of a month, Monday first, padded with the days around it. */
export function monthCells(year: number, month: number): Cell[] {
  const first = `${pad(year)}-${String(month + 1).padStart(2, '0')}-01`;
  const offset = (toDate(first).getUTCDay() + 6) % 7;
  const total = Math.ceil((offset + daysInMonth(year, month)) / 7) * 7;
  const start = addDays(first, -offset);
  return Array.from({ length: total }, (_, index) => {
    const day = addDays(start, index);
    return { day, inMonth: partsOf(day).month === month };
  });
}

/** `5 Jan 2026`. */
export function formatDay(day: string): string {
  const { year, month, date } = partsOf(day);
  return `${date} ${MONTHS[month].slice(0, 3)} ${pad(year)}`;
}

/** `January 2026`. */
export function formatMonth(day: string): string {
  const { year, month } = partsOf(day);
  return `${MONTHS[month]} ${pad(year)}`;
}
