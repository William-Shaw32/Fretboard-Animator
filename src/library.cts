import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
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
  close(): void;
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
  const database = await connectLibrary(readPassageJson);
  return {
    list: () => database.prepare("SELECT summary FROM animations ORDER BY sequence DESC").all()
      .map((row) => JSON.parse(row.summary as string) as AnimationSummary),
    read: (id) => {
      const row = database.prepare("SELECT score_json FROM animations WHERE id = ?").get(id);
      return (row?.score_json as string | undefined) ?? null;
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
  const { readPassageJson } = await import("./renderer/score.js");
  const database = await connectLibrary(readPassageJson);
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
  const { readPassageJson } = await import("./renderer/score.js");
  const database = await connectLibrary(readPassageJson);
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
  const database = await connectLibrary(readPassageJson);
  try {
    return insertAnimation(database, animation);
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

async function connectLibrary(parse: ParseAnimation): Promise<DatabaseSync> {
  const directory = process.env.FRETBOARD_ANIMATOR_DATA_DIR ?? resolve(__dirname, "../.library");
  if (!isAbsolute(directory)) throw new Error("FRETBOARD_ANIMATOR_DATA_DIR must be an absolute path.");
  mkdirSync(directory, { recursive: true });
  const database = new DatabaseSync(join(directory, "library.sqlite"), { timeout: 5_000 });

  try {
    const readVersion = database.prepare("PRAGMA user_version");
    const currentVersion = readVersion.get()?.user_version;
    if (currentVersion === librarySchemaVersion) return database;
    if (currentVersion !== 0) throw new Error("Unsupported animation library database version.");
    const sampleBytes = readFileSync(join(__dirname, "renderer", "t-bone-shuffle.json"));
    const sample = prepareAnimation(decodeAnimationBytes(sampleBytes), parse);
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
        insertAnimation(database, sample);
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
