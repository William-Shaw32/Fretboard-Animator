import assert from "node:assert/strict";
import { test } from "node:test";
import { shortenLabel } from "../dist/renderer/section-strip.js";

// Pretend every character is the same width, so "fits n" means at most n characters.
const fits = (n) => (text) => text.length <= n;

test("a name that fits is unchanged", () => {
  assert.equal(shortenLabel("Chorus 3", fits(8)), "Chorus 3");
  assert.equal(shortenLabel("Outro", fits(20)), "Outro");
});

test("a short ending survives, so similar sections stay distinguishable", () => {
  assert.equal(shortenLabel("Chorus 3", fits(7)), "Chor… 3");
  assert.equal(shortenLabel("Chorus 1", fits(7)), "Chor… 1");
  assert.equal(shortenLabel("Guitar Solo B", fits(12)), "Guitar So… B");
  assert.equal(shortenLabel("Verse IV", fits(6)), "Ve… IV");
  // Spaces before the cut are dropped rather than left before the ellipsis.
  assert.equal(shortenLabel("Guitar Solo B", fits(10)), "Guitar… B");
});

test("a name without a short ending is cut at the end", () => {
  assert.equal(shortenLabel("Outro Fade", fits(7)), "Outro…");
  assert.equal(shortenLabel("Interlude", fits(5)), "Inte…");
  assert.equal(shortenLabel("B", fits(0)), "B…");
});

test("when nothing of the start fits, the ending alone is kept if it fits", () => {
  assert.equal(shortenLabel("Chorus 3", fits(3)), "… 3");
  assert.equal(shortenLabel("Chorus 3", fits(2)), "C…");
});
