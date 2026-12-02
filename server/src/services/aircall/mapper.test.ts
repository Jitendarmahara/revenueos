import { test } from "node:test";
import assert from "node:assert/strict";
import { mapTranscription, classifyTranscript } from "./mapper.js";
import type { AircallTranscription } from "./types.js";

function tr(utts: { participant_type: string; text: string }[]): AircallTranscription {
  return { content: { language: "en", utterances: utts.map((u, i) => ({ ...u, start_time: i })) } };
}

test("maps internal->closer and external->customer", () => {
  const t = mapTranscription(tr([
    { participant_type: "internal", text: "Hi Alice" },
    { participant_type: "external", text: "Yes" },
  ]));
  assert.equal(t.turns.length, 2);
  assert.equal(t.turns[0].role, "closer");
  assert.equal(t.turns[1].role, "customer");
  assert.equal(t.closerTurns, 1);
  assert.equal(t.customerTurns, 1);
});

test("drops blank utterances", () => {
  const t = mapTranscription(tr([{ participant_type: "internal", text: "   " }]));
  assert.equal(t.turns.length, 0);
});

test("classifies reviewable (both sides speak)", () => {
  const t = mapTranscription(tr([
    { participant_type: "internal", text: "Hi" },
    { participant_type: "external", text: "Hello" },
  ]));
  assert.equal(classifyTranscript(t), "reviewable");
});

test("classifies empty / voicemail / one_sided", () => {
  assert.equal(classifyTranscript(mapTranscription(tr([]))), "empty");
  assert.equal(classifyTranscript(mapTranscription(null)), "empty");
  assert.equal(
    classifyTranscript(mapTranscription(tr([{ participant_type: "external", text: "call me back" }]))),
    "voicemail"
  );
  assert.equal(
    classifyTranscript(mapTranscription(tr([{ participant_type: "internal", text: "hello? hello?" }]))),
    "one_sided"
  );
});
