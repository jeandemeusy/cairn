/**
 * The test databases are set up by suites running in parallel processes
 * against one server, so setting them up must not race on the cluster-wide
 * role they share. Skipped without TEST_ADMIN_DATABASE_URL.
 *
 * The race only exists while the role is missing, so this is a real check when
 * the file runs first on a fresh server:
 *   sh scripts/with-test-db.sh node --import ./test/loader.mjs --test test/support-setup.test.ts
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { adminUrl, createTestDatabases } from "./support";

describe(
  "test database setup",
  { skip: !adminUrl && "TEST_ADMIN_DATABASE_URL not set" },
  () => {
    it("lets suites set up their databases at the same time", async () => {
      const prefixes = Array.from(
        { length: 8 },
        (_, index) => `cairn_s${index}`,
      );
      const results = await Promise.allSettled(
        prefixes.map((prefix) => createTestDatabases(prefix)),
      );
      const failed = results.filter((result) => result.status === "rejected");
      assert.equal(
        failed.length,
        0,
        failed.map((result) => String(result.reason)).join("; "),
      );
    });
  },
);
