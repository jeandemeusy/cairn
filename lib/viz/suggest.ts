import type { Builder } from "./builder";
import type { Options, VisualizationType } from "./config";

/**
 * A chart worth offering for a result, read off its columns and how many rows
 * there are. It is an ordinary builder: the chart builder opens with it
 * filled in and the form edits it from there.
 */
export type Suggestion = {
  id: "suggested";
  title: string;
  /** One line saying what the chart shows, in the result's own column names. */
  description: string;
  type: VisualizationType;
  builder: Builder;
  options?: Options;
};

type Column = { name: string; type: string };

const NUMERIC = ["integer", "bigint", "float", "numeric"];
const TEMPORAL = ["date", "timestamp", "timestamptz"];
const CATEGORICAL = ["text", "boolean"];

/** Up to this many points, bars read better than a line. */
const FEW_POINTS = 12;
/** Up to this many categories, a donut still reads. */
const FEW_CATEGORIES = 7;
/** Beyond this many bars, the smallest fold into "Others". */
const MOST_BARS = 20;
/** A line or bar chart carries at most this many measures. */
const MOST_MEASURES = 3;

const SHARE = /(^|_)(share|pct|percent|percentage|ratio|fraction)(_|$)/i;
/** An id or a position, not something to add up. */
const NOT_A_VALUE = /(^|_)(id|block|block_number|index|position)$/i;

const sum = (column: Column) => ({
  fn: "sum" as const,
  columns: [column.name],
  as: column.name,
});

export function suggestChart(
  columns: Column[],
  rowCount: number,
): Suggestion | null {
  if (rowCount < 1) return null;
  const numbers = columns.filter(
    (column) => NUMERIC.includes(column.type) && !NOT_A_VALUE.test(column.name),
  );
  if (!numbers.length) return null;

  if (rowCount === 1) {
    const [value] = numbers;
    return {
      id: "suggested",
      title: value.name,
      description: `${value.name} as a single number.`,
      type: "number",
      builder: { measures: [sum(value)] },
    };
  }

  const time =
    columns.find((column) => column.type === "date") ??
    columns.find((column) => column.type === "timestamptz") ??
    columns.find((column) => TEMPORAL.includes(column.type));
  const measures = numbers.slice(0, MOST_MEASURES).map(sum);
  const names = measures.map((measure) => measure.as).join(", ");
  if (time) {
    const bars = rowCount <= FEW_POINTS;
    return {
      id: "suggested",
      title: `${names} over ${time.name}`,
      description: `${names} at each ${time.name}, as ${bars ? "bars" : "a line"}.`,
      type: bars ? "bar" : "line",
      builder: { groups: [{ column: time.name }], measures },
    };
  }

  const category = columns.find(
    (column) => CATEGORICAL.includes(column.type) && column.name !== "network",
  );
  if (!category) return null;
  const share = numbers.find((column) => SHARE.test(column.name));
  if (share && rowCount <= FEW_CATEGORIES) {
    return {
      id: "suggested",
      title: `${share.name} by ${category.name}`,
      description: `How ${share.name} splits by ${category.name}, as a ring.`,
      type: "pie",
      builder: { groups: [{ column: category.name }], measures: [sum(share)] },
      options: { donut: true },
    };
  }
  return {
    id: "suggested",
    title: `${names} by ${category.name}`,
    description: `${names} for each ${category.name}, as bars.`,
    type: "bar",
    builder: {
      groups: [{ column: category.name }],
      measures,
      ...(rowCount > MOST_BARS ? { top: { n: MOST_BARS } } : {}),
    },
  };
}
