import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  formatCategory,
  formatTableText,
  formatValue,
} from "../app/viz/format";

describe("formatValue", () => {
  it("preserves low non-zero decimal values with scientific notation", () => {
    assert.equal(formatValue("0.00000123", "decimal"), "1.23E-6");
    assert.equal(formatValue("0.00000123", "number"), "1.23E-6");
  });

  it("preserves low non-zero token values converted from wei", () => {
    assert.equal(formatValue("1230000000000", "token"), "1.23E-6");
  });

  it("continues to render true zero as zero", () => {
    assert.equal(formatValue("0", "decimal"), "0");
    assert.equal(formatValue("0", "token"), "0");
  });

  it("keeps small values off zero in compact, percent and volume formats", () => {
    assert.equal(formatValue("0.0004", "compact"), "4E-4");
    assert.equal(formatValue("0.0000123", "percent"), "<0.1%");
    assert.equal(formatValue("-0.0000123", "percent"), ">-0.1%");
    assert.equal(formatValue("0.0000000042", "gigabytes"), "<0.01 KB");
  });

  it("leaves ordinary compact, percent and volume values alone", () => {
    assert.equal(formatValue("1234", "compact"), "1.2K");
    assert.equal(formatValue("0.2", "percent"), "20%");
    assert.equal(formatValue("0.5", "percent"), "50%");
    assert.equal(formatValue("0", "compact"), "0");
    assert.equal(formatValue("0", "percent"), "0%");
    assert.equal(formatValue("2.5", "gigabytes"), "2.5 GB");
  });
});

describe("table identifiers", () => {
  it("keeps explicitly configured text whole unless condensation is selected", () => {
    const address = "0x1234567890123456789012345678901234567890";
    assert.equal(formatTableText(address, { text: true }), address);
    assert.equal(
      formatTableText(address, { text: true, condensed: true }),
      "0x1234…7890",
    );
    assert.equal(formatTableText(address), "0x1234…7890");
  });
});

describe("formatCategory on a linear time axis", () => {
  it("reads epoch milliseconds back as the date or time they stand for", () => {
    const ms = Date.parse("2026-03-05T10:00:00Z");
    assert.equal(
      formatCategory(ms, "timestamptz"),
      formatCategory("2026-03-05T10:00:00.000Z", "timestamptz"),
    );
    assert.equal(
      formatCategory(Date.parse("2026-03-05"), "date"),
      formatCategory("2026-03-05", "date"),
    );
  });
});
