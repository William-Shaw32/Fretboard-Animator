import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import type { Passage } from "./renderer/score.js" with { "resolution-mode": "import" };

export const maxAnimationBytes = 8 * 1024 * 1024;
const animationIdPattern = /^[0-9a-f]{64}$/;
const librarySchemaVersion = 1;

export interface AnimationSummary {
  id: string;
  title: string;
  artist: string;
  instrument: string;
  section: string;
  performer?: string;
  recordingRange?: string;
}

export function isAnimationId(value: unknown): value is string {
  return typeof value === "string" && animationIdPattern.test(value);
}

interface SaveResult {
  status: "saved" | "already-saved";
  animation: AnimationSummary;
}

export interface AnimationLibrary {
  list(): AnimationSummary[];
  read(id: string): string | null;
  /**
   * Replaces the section markers of a saved animation that already has some, for renames, splits, deletes, moved
   * boundaries, and undo. Only the `sections` array's text changes. The edited score replaces the entry in place,
   * keeping its place in the list, under the ID of its new content. Returns the entry's new summary.
   */
  setSections(id: string, sections: readonly SectionEdit[]): AnimationSummary;
  /**
   * Sets the BPM of the tempo that starts at `startTick`, the same way: only that number's text changes, and the
   * entry keeps its place in the list under its new ID. Older formats have one tempo, at tick 0.
   */
  setTempo(id: string, startTick: number, bpm: number): AnimationSummary;
  close(): void;
}

export interface SectionEdit {
  label: string;
  startTick: number;
}

export const maxSectionLabelLength = 80;

/** Checks sections sent by the player, trimming each label. The Parser then checks ticks against the score. */
export function readSectionEdits(value: unknown): SectionEdit[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error("An animation with sections must keep at least one.");
  return value.map((item: unknown, index) => {
    const { label, startTick } = (item ?? {}) as Record<string, unknown>;
    const name = typeof label === "string" ? label.trim() : "";
    if (!name) throw new Error(`Section ${index + 1} needs a name.`);
    if (name.length > maxSectionLabelLength) throw new Error(`A section name can be at most ${maxSectionLabelLength} characters.`);
    if (!Number.isSafeInteger(startTick) || (startTick as number) < 0) throw new Error(`Section ${index + 1} has an invalid start.`);
    return { label: name, startTick: startTick as number };
  });
}

// Edits in the app stop at the fastest tempo version 3 allows (maxV3Bpm in score.ts), for every format version.
export const maxBpm = 300;
// Edits in the app also stop at a floor, so a drag can't run a song down to a near standstill.
export const minEditedBpm = 20;

/**
 * Checks a tempo edit sent by the player and returns the BPM's text. Edits stay from 20 to 300 BPM and keep at
 * most two decimal places, so 81.4 stays 81.4 and dragging never leaves a long fraction behind.
 */
export function readTempoEdit(startTick: unknown, bpm: unknown): { startTick: number; bpm: string } {
  if (!Number.isSafeInteger(startTick) || (startTick as number) < 0) throw new Error("The tempo change has an invalid start.");
  if (typeof bpm !== "number" || !Number.isFinite(bpm) || bpm < minEditedBpm || bpm > maxBpm) {
    throw new Error(`The tempo must be between ${minEditedBpm} and ${maxBpm} BPM.`);
  }
  const rounded = Math.round(bpm * 100) / 100;
  if (Math.abs(rounded - bpm) > 1e-9) throw new Error("The tempo can have at most two decimal places.");
  return { startTick: startTick as number, bpm: String(rounded) };
}

/** Writes sections one marker per line, indented to match the line that holds the `sections` key. */
function formatSections(sections: readonly SectionEdit[], indent: string): string {
  const lines = sections.map(({ label, startTick }) => `${indent}  { "label": ${JSON.stringify(label)}, "startTick": ${startTick} }`);
  return `[\n${lines.join(",\n")}\n${indent}]`;
}

type ParseAnimation = (text: string) => Passage;

interface PreparedAnimation {
  text: string;
  summary: AnimationSummary;
}

export function decodeAnimationBytes(bytes: Uint8Array): string {
  if (bytes.byteLength > maxAnimationBytes) throw new Error("Animation JSON exceeds 8 MiB.");
  try {
    // Retain a leading BOM so the Parser can reject it.
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error("Animation JSON must be valid UTF-8.");
  }
}

export async function openLibrary(): Promise<AnimationLibrary> {
  const { readPassageJson } = await import("./renderer/score.js");
  const { decodeScoreJson } = await import("./renderer/score-json.js");
  const database = await connectLibrary();
  const read = (id: string): string | null => {
    const row = database.prepare("SELECT score_json FROM animations WHERE id = ?").get(id);
    return (row?.score_json as string | undefined) ?? null;
  };
  /**
   * Replaces one value's text in a saved score, so the notes and the rest of the stored score keep their original
   * text. The Parser checks the edited score, which replaces the entry in place under the ID of its new content.
   */
  const rewrite = (
    id: string,
    edit: (text: string, spans: Map<string, [number, number]>, score: unknown) => [[number, number], string],
  ): AnimationSummary => {
    database.exec("BEGIN IMMEDIATE");
    try {
      const text = read(id);
      if (text === null) throw new Error("The animation was not found.");
      const spans = new Map<string, [number, number]>();
      const score = decodeScoreJson(text, spans);
      const [span, replacement] = edit(text, spans, score);
      const edited = prepareAnimation(text.slice(0, span[0]) + replacement + text.slice(span[1]), readPassageJson);
      const { id: newId } = edited.summary;
      if (newId !== id) {
        if (database.prepare("SELECT 1 FROM animations WHERE id = ?").get(newId)) {
          // The edited score is already in the library, so the old entry is now a duplicate.
          database.prepare("DELETE FROM animations WHERE id = ?").run(id);
        } else {
          database.prepare("UPDATE animations SET id = ?, score_json = ?, summary = ? WHERE id = ?")
            .run(newId, edited.text, JSON.stringify(edited.summary), id);
        }
      }
      database.exec("COMMIT");
      return edited.summary;
    } catch (error) {
      if (database.isTransaction) database.exec("ROLLBACK");
      throw error;
    }
  };
  return {
    list: () => database.prepare("SELECT summary FROM animations ORDER BY sequence DESC").all()
      .map((row) => JSON.parse(row.summary as string) as AnimationSummary),
    read,
    setSections: (id, edits) => {
      const sections = readSectionEdits(edits);
      return rewrite(id, (text, spans) => {
        const span = spans.get(`Animation["sections"]`);
        if (!span) throw new Error("The animation has no sections to edit.");
        const lineStart = text.lastIndexOf("\n", span[0]) + 1;
        const indent = /^[\t ]*/.exec(text.slice(lineStart, span[0]))![0];
        return [span, formatSections(sections, indent)];
      });
    },
    setTempo: (id, tick, value) => {
      const { startTick, bpm } = readTempoEdit(tick, value);
      return rewrite(id, (_text, spans, score) => {
        // Version 3 lists its tempos. Older formats have a single top-level bpm, which starts at tick 0.
        const tempos = (score as { tempos?: { startTick: number }[] }).tempos;
        const path = tempos
          ? `Animation["tempos"][${tempos.findIndex(tempo => tempo.startTick === startTick)}]["bpm"]`
          : startTick === 0 ? `Animation["bpm"]` : "";
        const span = spans.get(path);
        if (!span) throw new Error("The animation has no tempo starting there.");
        return [span, bpm];
      });
    },
    close: () => database.close(),
  };
}

export async function removeAnimations(ids: readonly string[]): Promise<AnimationSummary[]> {
  if (ids.length === 0) throw new Error("Give at least one animation ID to remove.");
  for (const id of ids) {
    if (!isAnimationId(id)) throw new Error(`${JSON.stringify(id)} is not a full animation ID.`);
  }
  if (new Set(ids).size !== ids.length) throw new Error("The same animation ID was given more than once.");
  const database = await connectLibrary();
  try {
    database.exec("BEGIN IMMEDIATE");
    try {
      const select = database.prepare("SELECT summary FROM animations WHERE id = ?");
      const remove = database.prepare("DELETE FROM animations WHERE id = ?");
      // Check every ID before deleting any, so a typo removes nothing.
      const summaries = ids.map((id) => {
        const row = select.get(id);
        if (!row) throw new Error(`Animation ${id} was not found. Nothing was removed.`);
        return JSON.parse(row.summary as string) as AnimationSummary;
      });
      for (const id of ids) {
        if (Number(remove.run(id).changes) !== 1) throw new Error(`Could not remove animation ${id}. Nothing was removed.`);
      }
      database.exec("COMMIT");
      return summaries;
    } catch (error) {
      if (database.isTransaction) database.exec("ROLLBACK");
      throw error;
    }
  } finally {
    database.close();
  }
}

/**
 * Rebuilds the database file so removed animations leave no bytes behind, then empties the write-ahead log.
 * Returns the number of animations kept. Fails, after compacting what it could, if another program
 * such as the open app keeps the log from being emptied.
 */
export async function compactLibrary(): Promise<number> {
  const database = await connectLibrary();
  try {
    database.exec("VACUUM");
    const checkpoint = database.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
    if (checkpoint?.busy !== 0) {
      throw new Error("The library is in use, so removed data may remain in its log. Close the app and run compact again.");
    }
    return Number(database.prepare("SELECT count(*) AS count FROM animations").get()?.count);
  } finally {
    database.close();
  }
}

export async function saveAnimation(text: string): Promise<SaveResult> {
  const { readPassageJson } = await import("./renderer/score.js");
  const animation = prepareAnimation(text, readPassageJson);
  const database = await connectLibrary();
  try {
    return insertAnimation(database, animation);
  } finally {
    database.close();
  }
}

interface ReplaceResult {
  /** `unchanged` when the revised score decodes to the same content as the old one. */
  status: "replaced" | "unchanged";
  previous: AnimationSummary;
  animation: AnimationSummary;
}

/**
 * Saves a revised score, such as a correction or an expansion, in place of a saved animation. The entry keeps its
 * place in the list, so "Recently added" still reflects when it was first added. The revised score gets the ID of
 * its new content. Fails, changing nothing, if the old ID is missing or the revised score is already another entry.
 */
export async function replaceAnimation(oldId: string, text: string): Promise<ReplaceResult> {
  if (!isAnimationId(oldId)) throw new Error("replace needs one full animation ID from list.");
  const { readPassageJson } = await import("./renderer/score.js");
  const revised = prepareAnimation(text, readPassageJson);
  const database = await connectLibrary();
  try {
    database.exec("BEGIN IMMEDIATE");
    try {
      const row = database.prepare("SELECT summary FROM animations WHERE id = ?").get(oldId);
      if (!row) throw new Error(`Animation ${oldId} was not found. Nothing was replaced.`);
      const previous = JSON.parse(row.summary as string) as AnimationSummary;
      const newId = revised.summary.id;
      if (newId !== oldId && database.prepare("SELECT 1 FROM animations WHERE id = ?").get(newId)) {
        throw new Error(`The revised score is already saved as ${newId}. Nothing was replaced.`);
      }
      database.prepare("UPDATE animations SET id = ?, score_json = ?, summary = ? WHERE id = ?")
        .run(newId, revised.text, JSON.stringify(revised.summary), oldId);
      database.exec("COMMIT");
      return { status: newId === oldId ? "unchanged" : "replaced", previous, animation: revised.summary };
    } catch (error) {
      if (database.isTransaction) database.exec("ROLLBACK");
      throw error;
    }
  } finally {
    database.close();
  }
}

function prepareAnimation(text: string, parse: ParseAnimation): PreparedAnimation {
  if (Buffer.byteLength(text, "utf8") > maxAnimationBytes) throw new Error("Animation JSON exceeds 8 MiB.");
  const { title, artist, instrument, section, performer, recordingRange } = parse(text);
  // Use decoded values for identity and preserve the original JSON for playback.
  const canonical = JSON.stringify(JSON.parse(text), (_key, value: unknown) => {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
    const fields = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(fields).sort().map((key) => [key, fields[key]]));
  });
  const id = createHash("sha256").update(canonical).digest("hex");
  return { text, summary: { id, title, artist, instrument, section, performer, recordingRange } };
}

async function connectLibrary(): Promise<DatabaseSync> {
  const directory = process.env.FRETBOARD_ANIMATOR_DATA_DIR ?? resolve(__dirname, "../.library");
  if (!isAbsolute(directory)) throw new Error("FRETBOARD_ANIMATOR_DATA_DIR must be an absolute path.");
  mkdirSync(directory, { recursive: true });
  const database = new DatabaseSync(join(directory, "library.sqlite"), { timeout: 5_000 });

  try {
    const readVersion = database.prepare("PRAGMA user_version");
    const currentVersion = readVersion.get()?.user_version;
    if (currentVersion === librarySchemaVersion) return database;
    if (currentVersion !== 0) throw new Error("Unsupported animation library database version.");
    await enableWal(database);
    database.exec("BEGIN IMMEDIATE");
    try {
      // Another process may have initialized the database while this one waited.
      const version = readVersion.get()?.user_version;
      if (version === 0) {
        database.exec(`CREATE TABLE animations (
          sequence INTEGER PRIMARY KEY,
          id TEXT NOT NULL UNIQUE,
          score_json TEXT NOT NULL,
          summary TEXT NOT NULL
        ) STRICT`);
        database.exec(`PRAGMA user_version = ${librarySchemaVersion}`);
      } else if (version !== librarySchemaVersion) {
        throw new Error("Unsupported animation library database version.");
      }
      database.exec("COMMIT");
    } catch (error) {
      if (database.isTransaction) database.exec("ROLLBACK");
      throw error;
    }
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

async function enableWal(database: DatabaseSync): Promise<void> {
  // SQLite can report SQLITE_BUSY immediately when two first-run processes try to change journal mode.
  for (let attempt = 1; ; attempt++) {
    try {
      database.exec("PRAGMA journal_mode = WAL");
      return;
    } catch (error) {
      if (attempt === 10 || !(error instanceof Error) || !("errcode" in error) ||
          typeof error.errcode !== "number" || (error.errcode & 0xff) !== 5) throw error;
      await delay(50);
    }
  }
}

function insertAnimation(database: DatabaseSync, { text, summary }: PreparedAnimation): SaveResult {
  const { changes } = database.prepare(`
    INSERT INTO animations (id, score_json, summary)
    VALUES (?, ?, ?)
    ON CONFLICT (id) DO NOTHING
  `).run(summary.id, text, JSON.stringify(summary));
  return { status: Number(changes) === 0 ? "already-saved" : "saved", animation: summary };
}
