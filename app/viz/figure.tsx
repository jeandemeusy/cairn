import { hasLongUnit, unitSuffix } from './kinds/number';

/**
 * A number tile's figure, its unit drawn smaller beside it. Without a unit it
 * is the bare text; a long one goes on a line of its own.
 */
export function Figure({ figure, unit }: { figure: string; unit?: string }) {
  if (!unit) return figure;
  return (
    <span>
      {figure}
      <span className={`figure-unit${hasLongUnit(unit) ? ' own-line' : ''}`}>
        {unitSuffix(unit)}
      </span>
    </span>
  );
}
