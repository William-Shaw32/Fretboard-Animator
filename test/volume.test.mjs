import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clampVolume, defaultMetronomeVolume, defaultVolume, describeVolume, loadMetronomeVolume, loadVolume, maxVolumeGain,
  saveMetronomeVolume, saveVolume, volumeGain,
} from "../dist/renderer/volume.js";

test("the volume starts at the default and keeps what the player sets", () => {
  assert.equal(loadVolume(), defaultVolume);
  assert.equal(saveVolume(42.4), 42);
  assert.equal(loadVolume(), 42);
  assert.equal(saveVolume(100), 100);
  saveVolume(defaultVolume);
});

test("the metronome has its own level, starting at the clicks as synthesized", () => {
  assert.equal(defaultMetronomeVolume, 50);
  assert.equal(volumeGain(defaultMetronomeVolume), 1);
  assert.equal(loadMetronomeVolume(), defaultMetronomeVolume);
  saveMetronomeVolume(80);
  assert.equal(loadMetronomeVolume(), 80);
  assert.equal(loadVolume(), defaultVolume);
  saveMetronomeVolume(defaultMetronomeVolume);
});

test("volume levels stay on the fader", () => {
  assert.equal(clampVolume(-5), 0);
  assert.equal(clampVolume(130), 100);
  assert.equal(clampVolume(Number.NaN), defaultVolume);
});

test("the fader runs from silence to 6 dB over the notes as synthesized", () => {
  assert.equal(volumeGain(0), 0);
  assert.equal(volumeGain(50), 1);
  assert.equal(volumeGain(100), maxVolumeGain);
  assert.equal(maxVolumeGain, 2);
  // The default starts about 3 dB louder than the notes as synthesized.
  assert.equal(defaultVolume, 70);
  assert.ok(Math.abs(20 * Math.log10(volumeGain(defaultVolume)) - 2.9) < 0.1);
});

test("even the top of the fader leaves the loudest note unclipped", async () => {
  const { writeNotes } = await import("../dist/renderer/audio.js");
  const rate = 48000;
  let peak = 0;
  for (const frequency of [41.2, 98, 196, 392, 784]) {
    const samples = new Float32Array(rate);
    writeNotes(samples, rate, [{ start: 0, end: 1, frequency, downbeat: true }]);
    for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  }
  assert.ok(peak * maxVolumeGain < 0.95, `peak ${peak * maxVolumeGain}`);
});

test("volume descriptions", () => {
  assert.equal(describeVolume(0), "Muted");
  assert.equal(describeVolume(65), "65%");
});
