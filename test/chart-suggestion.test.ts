import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { compileBuilder } from "../lib/viz/builder";
import { suggestChart } from "../lib/viz/suggest";

const day = { name: "day", type: "date" };
const text = (name: string) => ({ name, type: "text" });
const num = (name: string) => ({ name, type: "bigint" });

describe("chart suggestion", () => {
  it("suggests nothing for an empty or non-numeric result", () => {
    assert.equal(suggestChart([day, num("n")], 0), null);
    assert.equal(suggestChart([day, text("kind")], 30), null);
    assert.equal(suggestChart([text("kind"), num("block")], 5), null);
  });

  it("draws a time series as a line, or as bars when it has few points", () => {
    const many = suggestChart([day, num("gb"), num("users")], 90);
    assert.equal(many?.type, "line");
    assert.deepEqual(many?.builder.groups, [{ column: "day" }]);
    assert.deepEqual(
      many?.builder.measures?.map((measure) => measure.as),
      ["gb", "users"],
    );
    assert.equal(suggestChart([day, num("gb")], 8)?.type, "bar");
  });

  it("prefers a date over a timestamp for the axis", () => {
    const at = { name: "at", type: "timestamptz" };
    assert.equal(
      suggestChart([at, day, num("n")], 40)?.builder.groups?.[0].column,
      "day",
    );
  });

  it("draws a category and a number as bars, folding a long tail", () => {
    const few = suggestChart([text("kind"), num("n")], 10);
    assert.equal(few?.type, "bar");
    assert.equal(few?.builder.top, undefined);
    assert.deepEqual(suggestChart([text("kind"), num("n")], 80)?.builder.top, {
      n: 20,
    });
  });

  it("draws a single row of numbers as a stat tile", () => {
    const tile = suggestChart([num("total"), num("other")], 1);
    assert.equal(tile?.type, "number");
    assert.equal(tile?.builder.measures?.length, 1);
  });

  it("draws a share over few categories as a donut, else as bars", () => {
    const donut = suggestChart([text("kind"), num("share")], 4);
    assert.equal(donut?.type, "pie");
    assert.equal(donut?.options?.donut, true);
    assert.equal(suggestChart([text("kind"), num("share")], 30)?.type, "bar");
  });

  it("ignores ids and block numbers as values", () => {
    assert.equal(
      suggestChart([text("kind"), num("block"), num("n")], 5)?.builder
        .measures?.[0].as,
      "n",
    );
  });

  it("builds into a drawable chart", () => {
    for (const [columns, rows] of [
      [[day, num("gb")], 90],
      [[text("kind"), num("share")], 4],
      [[num("total")], 1],
    ] as const) {
      const suggestion = suggestChart([...columns], rows);
      assert.ok(suggestion);
      compileBuilder(suggestion.type, suggestion.builder);
    }
  });
});
