'use client';

import { asText } from '@/lib/viz/text';

import { usePalette } from '../../style';
import { formatValue, toNumber } from '../format';
import { shareSeries } from '../series';
import { Missing, index, type VisualizationProps } from './shared';

/** Each label's share of the total, as horizontal bars, largest first. */
export function Share({
  encoding,
  options,
  columns,
  rows,
  height,
  onSelect,
}: VisualizationProps) {
  const palette = usePalette();
  const xAt = index(columns, encoding.x);
  const yAt = index(columns, encoding.y?.[0] ?? encoding.value);
  if (xAt < 0 || yAt < 0) {
    return (
      <Missing
        message="Choose a label column (x) and a value column (y)."
        height={height}
      />
    );
  }
  // Labels are series here: they take the same colours, names and hiding.
  const styles = new Map(
    shareSeries(columns, rows, encoding, options, palette).map((entry) => [
      entry.key,
      entry,
    ]),
  );
  const entries = rows
    .map((row) => ({
      row,
      label: row[xAt],
      value: toNumber(row[yAt]) ?? 0,
      style: styles.get(asText(row[xAt] ?? 'null'))!,
    }))
    .sort((a, b) => b.value - a.value)
    .filter((entry) => entry.style && !entry.style.hidden);
  const total = entries.reduce((sum, entry) => sum + entry.value, 0);
  return (
    <ol className="viz-share" style={{ maxHeight: height }}>
      {entries.map((entry) => {
        const share = total > 0 ? entry.value / total : 0;
        const content = (
          <>
            <span
              className="viz-share-label"
              title={String(entry.label as string)}
            >
              {entry.style.label}
            </span>
            <span className="viz-share-bar">
              <i
                style={{
                  width: `${Math.max(share * 100, 0.5)}%`,
                  background: entry.style.color,
                }}
              />
            </span>
            <span className="viz-share-value">
              {formatValue(share, 'percent')}
              <small>{formatValue(entry.value, options.format)}</small>
            </span>
          </>
        );
        return (
          <li key={String(entry.label as string)}>
            {onSelect ? (
              <button
                type="button"
                onClick={() =>
                  onSelect(
                    Object.fromEntries(
                      columns.map((column, i) => [column.name, entry.row[i]]),
                    ),
                  )
                }
              >
                {content}
              </button>
            ) : (
              content
            )}
          </li>
        );
      })}
    </ol>
  );
}
