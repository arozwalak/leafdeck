import assert from "node:assert/strict";
import { test } from "node:test";

import { ConfigError } from "../src/core/config-error.ts";
import { readRetentionConfig, retentionFor, type RetentionSettings } from "../src/core/retention-rules.ts";

const DEFAULTS: RetentionSettings = { low: 0.85, medium: 0.9, high: 0.93, maxIntervalDays: 365 };

test("the ticket 08 table: low 83/85/87, medium 88/90/92, high 91/93/95 for difficulty 1/3/5", () => {
  const table = {
    low: [0.83, 0.85, 0.87],
    medium: [0.88, 0.9, 0.92],
    high: [0.91, 0.93, 0.95],
  } as const;
  for (const [yieldName, [d1, d3, d5]] of Object.entries(table) as Array<[keyof typeof table, readonly number[]]>) {
    assert.equal(retentionFor({ yield: yieldName, difficulty: 1 }, DEFAULTS), d1, `${yieldName} d1`);
    assert.equal(retentionFor({ yield: yieldName, difficulty: 3 }, DEFAULTS), d3, `${yieldName} d3`);
    assert.equal(retentionFor({ yield: yieldName, difficulty: 5 }, DEFAULTS), d5, `${yieldName} d5`);
  }
});

test("difficulty 2 and 4 sit one point from 3", () => {
  assert.equal(retentionFor({ yield: "medium", difficulty: 2 }, DEFAULTS), 0.89);
  assert.equal(retentionFor({ yield: "medium", difficulty: 4 }, DEFAULTS), 0.91);
  assert.equal(retentionFor({ yield: "high", difficulty: 2 }, DEFAULTS), 0.92);
  assert.equal(retentionFor({ yield: "low", difficulty: 4 }, DEFAULTS), 0.86);
});

test("an untagged leaf (medium, difficulty 3) keeps today's 90%", () => {
  assert.equal(retentionFor({ yield: "medium", difficulty: 3 }, DEFAULTS), 0.9);
});

test("the result is rounded, so equal inputs give equal numbers", () => {
  // 0.93 - 2 * 0.01 is 0.9100000000000001 in floating point.
  assert.equal(retentionFor({ yield: "high", difficulty: 1 }, DEFAULTS), 0.91);
  assert.equal(String(retentionFor({ yield: "low", difficulty: 2 }, DEFAULTS)), "0.84");
});

test("the result is clamped to 83 to 95 percent", () => {
  const wide: RetentionSettings = { low: 0.7, medium: 0.9, high: 0.99, maxIntervalDays: 365 };
  assert.equal(retentionFor({ yield: "low", difficulty: 1 }, wide), 0.83);
  assert.equal(retentionFor({ yield: "high", difficulty: 5 }, wide), 0.95);
  assert.equal(retentionFor({ yield: "high", difficulty: 3 }, wide), 0.95);
});

test("readRetentionConfig: the defaults are 85, 90, 93 percent and 365 days", () => {
  assert.deepEqual(readRetentionConfig({}), DEFAULTS);
});

test("readRetentionConfig: percent become fractions, the cap is whole days, blanks use the default", () => {
  assert.deepEqual(readRetentionConfig({ LEAFDECK_RETENTION_LOW: "80", LEAFDECK_RETENTION_MEDIUM: " 91 ", LEAFDECK_RETENTION_HIGH: "96.5", LEAFDECK_MAX_INTERVAL_DAYS: "180" }), { low: 0.8, medium: 0.91, high: 0.965, maxIntervalDays: 180 });
  assert.deepEqual(readRetentionConfig({ LEAFDECK_RETENTION_LOW: "", LEAFDECK_MAX_INTERVAL_DAYS: "  " }), DEFAULTS);
});

test("readRetentionConfig: the limits themselves are accepted", () => {
  assert.deepEqual(readRetentionConfig({ LEAFDECK_RETENTION_LOW: "70", LEAFDECK_RETENTION_HIGH: "99", LEAFDECK_MAX_INTERVAL_DAYS: "30" }), { low: 0.7, medium: 0.9, high: 0.99, maxIntervalDays: 30 });
  assert.equal(readRetentionConfig({ LEAFDECK_MAX_INTERVAL_DAYS: "36500" }).maxIntervalDays, 36500);
});

test("a bad value stops the start with what, why and fix, and names the variable", () => {
  const cases: Array<[string, string]> = [
    ["LEAFDECK_RETENTION_LOW", "abc"],
    ["LEAFDECK_RETENTION_LOW", "69.9"],
    ["LEAFDECK_RETENTION_MEDIUM", "100"],
    ["LEAFDECK_RETENTION_HIGH", "0.93"],
    ["LEAFDECK_RETENTION_HIGH", "-5"],
    ["LEAFDECK_RETENTION_HIGH", "NaN"],
    ["LEAFDECK_RETENTION_HIGH", "Infinity"],
    ["LEAFDECK_MAX_INTERVAL_DAYS", "29"],
    ["LEAFDECK_MAX_INTERVAL_DAYS", "36501"],
    ["LEAFDECK_MAX_INTERVAL_DAYS", "365.5"],
    ["LEAFDECK_MAX_INTERVAL_DAYS", "a year"],
  ];
  for (const [name, value] of cases) {
    assert.throws(
      () => readRetentionConfig({ [name]: value }),
      (error) => error instanceof ConfigError && error.fact.includes(name) && error.fact.includes(JSON.stringify(value)) && error.fix.includes(name) && error.reason !== "",
      `${name}=${value}`,
    );
  }
});

test("a 0.93 typed as a fraction is explained, because the setting is a percent", () => {
  assert.throws(
    () => readRetentionConfig({ LEAFDECK_RETENTION_HIGH: "0.93" }),
    (error) => error instanceof ConfigError && /percent/.test(error.reason),
  );
});
