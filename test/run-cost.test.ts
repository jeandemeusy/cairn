import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { tookInAll } from "../app/(studio)/time";
import {
  compactCount,
  dayCost,
  runCost,
  type RecentRun,
} from "../lib/query/run-cost";

const run = (
  durationMs: number | null,
  rowCount: string | null = "1000",
  status: RecentRun["status"] = "succeeded",
  limitMs = 60_000,
): RecentRun => ({ status, durationMs, rowCount, limitMs });

describe("run cost", () => {
  it("adds a schedule up to a day, over every data source", () => {
    assert.deepEqual(dayCost(2_000, 300, 2), { runs: 576, ms: 1_152_000 });
    assert.deepEqual(dayCost(2_000, 86_400, 1), { runs: 1, ms: 2_000 });
    assert.equal(dayCost(2_000, 86_400, 0).runs, 1);
  });

  it("writes run time added up", () => {
    assert.deepEqual(
      [0, 400, 48_000, 27 * 60_000, 192 * 60_000, 180 * 60_000, 52 * 3_600_000].map(
        tookInAll,
      ),
      ["0 s", "under 1 s", "48 s", "27 min", "3 h 12 min", "3 h", "2 d 4 h"],
    );
  });

  it("says nothing without enough history", () => {
    assert.equal(runCost([]), null);
    assert.equal(runCost([run(100), run(200)]), null);
    assert.equal(
      runCost([run(100), run(200), run(null), run(300, null, "running")]),
      null,
    );
  });

  it("reads the median, the 95th percentile and the usual row count", () => {
    const cost = runCost([
      run(2000, "50000"),
      run(4000, "54000"),
      run(6000, "58000"),
    ]);
    assert.equal(cost?.medianMs, 4000);
    assert.equal(cost?.p95Ms, 5800);
    assert.equal(cost?.rows, 54000);
    assert.equal(cost?.tone, "normal");
  });

  it("warns when the slowest runs come near the limit", () => {
    const cost = runCost([
      run(10_000),
      run(20_000),
      run(58_000, null, "failed"),
    ]);
    assert.equal(cost?.tone, "warn");
    assert.ok((cost?.limitShare ?? 0) > 0.75);
    assert.equal(cost?.rows, 1000);
  });

  it("has no row count when no run succeeded", () => {
    const failed = [
      run(1, null, "failed"),
      run(2, null, "failed"),
      run(3, null, "failed"),
    ];
    assert.equal(runCost(failed)?.rows, null);
  });

  it("writes counts briefly", () => {
    assert.equal(compactCount(830), "830");
    assert.equal(compactCount(1200), "1.2k");
    assert.equal(compactCount(54_000), "54k");
    assert.equal(compactCount(1_000_000), "1M");
    assert.equal(compactCount(2_500_000), "2.5M");
  });
});
