import { every } from './time';

const CHOICES: Array<{ label: string; value: number | null }> = [
  { label: 'Not scheduled', value: null },
  { label: 'Every minute', value: 60 },
  { label: 'Every 5 minutes', value: 300 },
  { label: 'Every 15 minutes', value: 900 },
  { label: 'Hourly', value: 3_600 },
  { label: 'Every 6 hours', value: 21_600 },
  { label: 'Daily', value: 86_400 },
];

/** The intervals offered, and the current one when it is another. */
export function refreshOptions(current: number | null) {
  if (CHOICES.some((choice) => choice.value === current)) return CHOICES;
  const text = every(current);
  const own = { label: text[0].toUpperCase() + text.slice(1), value: current };
  return [...CHOICES, own].sort((a, b) => (a.value ?? 0) - (b.value ?? 0));
}
