import { defaultMetronome, type ClickAccent, type ClickSpacing, type MetronomeSettings } from "./audio.js";

// How the player set the metronome for each animation during this session. Nothing is saved: every session starts
// with the defaults. Entries are keyed by the animation's identity (artist, title, instrument, section, range),
// which edits to its sections or tempo keep.
const sessionSettings = new Map<string, MetronomeSettings>();

// Earlier builds kept these settings in localStorage. Clear that, so nothing carries over between sessions.
try {
  localStorage.removeItem("fretboard-animator.metronome");
} catch {
  // Nothing to clear if storage is unavailable.
}

export const maxAccentEvery = 12;

const spacings: readonly ClickSpacing[] = ["beat", "half", "double"];

/** The settings last used for an animation this session, or the defaults. */
export function loadMetronomeSettings(key: string): MetronomeSettings {
  return sessionSettings.get(key) ?? { ...defaultMetronome };
}

/** Remembers an animation's settings until the app closes. */
export function saveMetronomeSettings(key: string, settings: MetronomeSettings): void {
  sessionSettings.set(key, { clicks: settings.clicks, accent: settings.accent });
}

/** Reads a setting from the options panel's select values. */
export function readClickSpacing(value: string): ClickSpacing {
  return spacings.find(spacing => spacing === value) ?? defaultMetronome.clicks;
}

export function readClickAccent(value: string): ClickAccent {
  if (value === "bar" || value === "none") return value;
  const every = Number(value);
  return Number.isInteger(every) && every >= 2 && every <= maxAccentEvery ? every : defaultMetronome.accent;
}
