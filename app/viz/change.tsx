import type { ComparisonLine } from './kinds/comparison';

/** How a number tile's figure moved: coloured only when that is good or bad news. */
export function Change({ line }: { line: ComparisonLine }) {
  return (
    <span className={`figure-change ${line.tone}`} title={line.title}>
      {line.text}
    </span>
  );
}
