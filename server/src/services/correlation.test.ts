import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizePhone, phoneMatch } from "./correlation.js";

test("normalizePhone strips to digits", () => {
  assert.equal(normalizePhone("+1 (212) 555-0100"), "12125550100");
  assert.equal(normalizePhone("+12125550100"), "12125550100");
  assert.equal(normalizePhone(null), "");
});

test("phoneMatch: exact and last-10 (country-code tolerant)", () => {
  assert.equal(phoneMatch("12125550100", "12125550100"), true); // exact
  assert.equal(phoneMatch("12125550100", "2125550100"), true); // +1 vs bare
  assert.equal(phoneMatch("12125550100", "12125550199"), false); // different number
  assert.equal(phoneMatch("", "12125550100"), false); // empty never matches
});
