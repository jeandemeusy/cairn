import { unitSuffix } from './kinds/number';

/**
 * A number tile's figure, its unit drawn smaller beside it. Without a unit it
 * is the bare text.
 */
export function Figure({ figure, unit }: { figure: string; unit?: string }) {
  if (!unit) return figure;
  return (
    <span>
      {figure}
      <span className="figure-unit">{unitSuffix(unit)}</span>
    </span>
  );
}
