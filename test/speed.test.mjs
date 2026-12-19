import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { notesAtSpeed } from "../dist/renderer/audio.js";
import { readPassageJson } from "../dist/renderer/score.js";
import {
  clampSpeed, defaultSpeed, loadSpeed, maxSpeed, minSpeed, saveSpeed, speedAtFraction, speedFraction,
} from "../dist/renderer/speed.js";

const bundled = readPassageJson(readFileSync(new URL("./fixtures/t-bone-shuffle-v1.json", import.meta.url), "utf8"));

test("speeds land on 5% steps from 25% to 150%", () => {
  assert.equal(defaultSpeed, 100);
  assert.equal(clampSpeed(73), 75);
  assert.equal(clampSpeed(72.4), 70);
  assert.equal(clampSpeed(10), minSpeed);
  assert.equal(clampSpeed(400), maxSpeed);
  assert.equal(clampSpeed(Number.NaN), 100);
});

test("the slider runs from 25% at its left end to 150% at its right", () => {
  assert.equal(speedFraction(25), 0);
  assert.equal(speedFraction(150), 1);
  assert.equal(speedFraction(100), 0.6);
  assert.equal(speedAtFraction(0.6), 100);
  assert.equal(speedAtFraction(0.41), 75);
  assert.equal(speedAtFraction(-1), 25);
  assert.equal(speedAtFraction(2), 150);
});

test("each animation keeps its own speed for the session", () => {
  assert.equal(loadSpeed("a"), 100);
  assert.equal(saveSpeed("a", 61), 60);
  assert.equal(loadSpeed("a"), 60);
  assert.equal(loadSpeed("b"), 100);
  saveSpeed("a", 100);
  assert.equal(loadSpeed("a"), 100);
});

test("slowed notes start and end later in proportion, at the same pitch", () => {
  const slow = notesAtSpeed(bundled.notes, 0.5);
  assert.equal(slow.length, bundled.notes.length);
  bundled.notes.forEach((note, index) => {
    assert.equal(slow[index].start, note.start * 2);
    assert.equal(slow[index].end, note.end * 2);
    assert.equal(slow[index].frequency, note.frequency);
  });
  assert.equal(notesAtSpeed(bundled.notes, 1), bundled.notes);
});
