import { test } from "node:test";
import assert from "node:assert/strict";
import { rollupOverall, type ReviewCriterion } from "./review.js";

const c = (name: string, score: number): ReviewCriterion => ({ name, score, evidence: "", feedback: "" });

test("overall is the deterministic weighted roll-up of the rubric", () => {
  const criteria = [
    c("Opening & rapport", 80), // .15
    c("Discovery & listening", 60), // .20
    c("Objection handling", 100), // .25
    c("Product knowledge", 40), // .15
    c("Closing & next step", 90), // .25
  ];
  // .15*80 + .20*60 + .25*100 + .15*40 + .25*90 = 12+12+25+6+22.5 = 77.5 -> 78
  assert.equal(rollupOverall(criteria, 0), 78);
});

test("unknown criterion names fall back to equal weight (simple average)", () => {
  const criteria = [c("A", 50), c("B", 100)];
  assert.equal(rollupOverall(criteria, 0), 75);
});

test("no criteria -> fallback", () => {
  assert.equal(rollupOverall([], 42), 42);
});
