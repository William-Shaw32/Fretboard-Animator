import { defaultMetronome, type ClickAccent, type ClickSpacing, type MetronomeSettings } from "./audio.js";

// How the player last set the metronome for each animation. It's a listening preference, not part of the music,
// so it stays in the app (renderer localStorage) rather than in the saved score. Entries are keyed by the
// animation's identity (artist, title, instrument, section, range), which edits to its sections or tempo keep.
const storageKey = "fretboard-animator.metronome";

export const maxAccentEvery = 12;

const spacings: readonly ClickSpacing[] = ["beat", "half", "double"];

function readAccent(value: unknown): ClickAccent | undefined {
  if (value === "bar" || value === "none") return value;
  return Number.isInteger(value) && (value as number) >= 2 && (value as number) <= maxAccentEvery ? value as number : undefined;
}

function loadAll(): Record<string, MetronomeSettings> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
    return stored && typeof stored === "object" ? stored as Record<string, MetronomeSettings> : {};
  } catch {
    // Start with the defaults if the saved settings can't be read.
    return {};
  }
}

/** The settings last used for an animation, or the defaults. Anything unreadable falls back to its default. */
export function loadMetronomeSettings(key: string): MetronomeSettings {
  const saved = loadAll()[key] as Partial<Record<keyof MetronomeSettings, unknown>> | undefined;
  const clicks = spacings.find(spacing => spacing === saved?.clicks) ?? defaultMetronome.clicks;
  return { clicks, accent: readAccent(saved?.accent) ?? defaultMetronome.accent };
}

/** Remembers an animation's settings. The defaults aren't stored, so the list only holds songs that differ. */
export function saveMetronomeSettings(key: string, settings: MetronomeSettings): void {
  const all = loadAll();
  if (settings.clicks === defaultMetronome.clicks && settings.accent === defaultMetronome.accent) delete all[key];
  else all[key] = { clicks: settings.clicks, accent: settings.accent };
  try {
    localStorage.setItem(storageKey, JSON.stringify(all));
  } catch (error) {
    console.error("Could not save the metronome settings.", error);
  }
}

/** Reads a setting from the options panel's select values. */
export function readClickSpacing(value: string): ClickSpacing {
  return spacings.find(spacing => spacing === value) ?? defaultMetronome.clicks;
}

export function readClickAccent(value: string): ClickAccent {
  return readAccent(/^\d+$/.test(value) ? Number(value) : value) ?? defaultMetronome.accent;
}
