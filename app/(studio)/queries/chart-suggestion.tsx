'use client';

import { useMemo } from 'react';
import { Sparkles } from 'lucide-react';

import { suggestChart, type Suggestion } from '@/lib/viz/suggest';

/**
 * Under a result table: the chart its columns suggest, one click from the
 * chart builder with the fields filled in. Nothing when no chart fits.
 */
export function ChartSuggestion({
  columns,
  rowCount,
  onPick,
}: {
  columns: Array<{ name: string; type: string }>;
  rowCount: number;
  onPick: (suggestion: Suggestion) => void;
}) {
  const suggestion = useMemo(
    () => suggestChart(columns, rowCount),
    [columns, rowCount],
  );
  if (!suggestion) return null;
  return (
    <div className="chart-suggestion">
      <Sparkles size={14} aria-hidden="true" />
      <span className="studio-muted">{suggestion.description}</span>
      <button
        type="button"
        className="studio-button"
        onClick={() => onPick(suggestion)}
      >
        Chart this
      </button>
    </div>
  );
}
