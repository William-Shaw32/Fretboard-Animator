import assert from "node:assert/strict";
import { test } from "node:test";
import { animationKey, buildLibraryTree } from "../dist/renderer/library-tree.js";

// Newest first, as the library lists them.
const library = [
  { id: "a", title: "Moonage Daydream", artist: "David Bowie", instrument: "Bass", section: "Second chorus", performer: "Trevor Bolder" },
  { id: "b", title: "Pride and Joy", artist: "Stevie Ray Vaughan", instrument: "Guitar", section: "Intro riff" },
  { id: "c", title: "Moonage Daydream", artist: "David Bowie", instrument: "Bass", section: "First chorus", performer: "Trevor Bolder" },
  { id: "d", title: "Ramble On", artist: "Led Zeppelin", instrument: "Bass", section: "Intro", performer: "John Paul Jones" },
  { id: "e", title: "The Lemon Song", artist: "Led Zeppelin", instrument: "bass", section: "Bridge", performer: "John Paul Jones" },
  { id: "f", title: "Pride and Joy", artist: "Stevie Ray Vaughan", instrument: "Bass", section: "First solo chorus", performer: "Tommy Shannon" },
];

const options = { grouping: "artist", sort: "name", instrument: "", query: "", openedAt: {} };

/** The tree as indented lines: "▸ label (count)" for groups, the animation ID for rows. */
function outline(tree) {
  const lines = [];
  const walk = (nodes, depth) => {
    for (const node of nodes) {
      const indent = "  ".repeat(depth);
      if (node.kind === "animation") lines.push(`${indent}${node.animation.id}`);
      else {
        lines.push(`${indent}${node.openForSearch ? "▾" : "▸"} ${node.label} (${node.count})`);
        walk(node.children, depth + 1);
      }
    }
  };
  walk(tree.nodes, 0);
  return lines;
}

test("artist grouping nests songs under artists, and a song with one animation is just a row", () => {
  const tree = buildLibraryTree(library, options);
  assert.equal(tree.shown, 6);
  assert.deepEqual(outline(tree), [
    "▸ David Bowie (2)",
    "  ▸ Moonage Daydream (2)",
    "    c",
    "    a",
    "▸ Led Zeppelin (2)",
    "  d",
    "  e",
    "▸ Stevie Ray Vaughan (2)",
    "  ▸ Pride and Joy (2)",
    "    f",
    "    b",
  ]);
  // A row repeats only what no group above it shows.
  const bowie = tree.nodes[0];
  const song = bowie.children[0];
  assert.deepEqual([song.children[0].showTitle, song.children[0].showArtist], [false, false]);
  assert.deepEqual([tree.nodes[1].children[0].showTitle, tree.nodes[1].children[0].showArtist], [true, false]);
});

test("each grouping nests the same animations differently", () => {
  assert.deepEqual(outline(buildLibraryTree(library, { ...options, grouping: "instrument" })), [
    "▸ Bass (5)",
    "  ▸ Moonage Daydream (2)",
    "    c",
    "    a",
    "  f",
    "  d",
    "  e",
    "▸ Guitar (1)",
    "  b",
  ]);
  const songs = buildLibraryTree(library, { ...options, grouping: "song" });
  assert.deepEqual(outline(songs), ["▸ Moonage Daydream (2)", "  c", "  a", "▸ Pride and Joy (2)", "  f", "  b", "d", "e"]);
  // Without an artist group, a song group names its artist.
  assert.equal(songs.nodes[0].detail, "David Bowie");
  const flat = buildLibraryTree(library, { ...options, grouping: "none" });
  assert.deepEqual(outline(flat), ["c", "a", "f", "b", "d", "e"]);
  assert.ok(flat.nodes.every(node => node.showTitle && node.showArtist));
});

test("sorting orders every level by name, by when it was added, or by when it was opened", () => {
  assert.deepEqual(outline(buildLibraryTree(library, { ...options, grouping: "none", sort: "added" })), ["a", "b", "c", "d", "e", "f"]);
  const openedAt = { [animationKey(library[4])]: 200, [animationKey(library[1])]: 100 };
  // Opened animations come first, most recent first; the rest follow in the order they were added.
  assert.deepEqual(outline(buildLibraryTree(library, { ...options, sort: "opened", openedAt })), [
    "▸ Led Zeppelin (2)",
    "  e",
    "  d",
    "▸ Stevie Ray Vaughan (2)",
    "  ▸ Pride and Joy (2)",
    "    b",
    "    f",
    "▸ David Bowie (2)",
    "  ▸ Moonage Daydream (2)",
    "    a",
    "    c",
  ]);
});

test("the instrument filter matches regardless of case", () => {
  const bass = buildLibraryTree(library, { ...options, grouping: "none", instrument: "Bass" });
  assert.deepEqual(outline(bass), ["c", "a", "f", "d", "e"]);
  assert.equal(buildLibraryTree(library, { ...options, instrument: "Guitar" }).shown, 1);
});

test("search matches every word in any field, ignoring case and accents", () => {
  const search = (query, grouping = "artist") => outline(buildLibraryTree(library, { ...options, grouping, query }));
  assert.deepEqual(search("jones"), ["▾ Led Zeppelin (2)", "  d", "  e"]);
  assert.deepEqual(search("TOMMY solo"), ["▾ Stevie Ray Vaughan (1)", "  f"]);
  assert.deepEqual(search("nothing here"), []);
  const accented = [{ ...library[0], performer: "Zoë" }];
  assert.equal(buildLibraryTree(accented, { ...options, query: "zoe" }).shown, 1);
});

test("search opens the groups that hold matches, unless it matched the groups above them", () => {
  // "chorus" matches inside the songs, so both the artist and the song open to show it.
  assert.deepEqual(outline(buildLibraryTree(library, { ...options, query: "chorus" })), [
    "▾ David Bowie (2)",
    "  ▾ Moonage Daydream (2)",
    "    c",
    "    a",
    "▾ Stevie Ray Vaughan (1)",
    "  f",
  ]);
  // "bowie" names the artist, so the artist opens and its songs keep the state the player left them in.
  assert.deepEqual(outline(buildLibraryTree(library, { ...options, query: "bowie" })), [
    "▾ David Bowie (2)",
    "  ▸ Moonage Daydream (2)",
    "    c",
    "    a",
  ]);
});

test("an animation keeps its key when a section edit gives it a new ID", () => {
  assert.equal(animationKey({ ...library[0], id: "z" }), animationKey(library[0]));
  assert.notEqual(animationKey(library[0]), animationKey(library[2]));
});
