/**
 * The instrument volume fader, and the metronome's. A level is a percentage of the fader's travel, 0 to 100.
 * It's a listening preference for the session: every launch starts at the default, and opening another
 * animation keeps it. Nothing is saved.
 */

export const defaultVolume = 70;

/**
 * The gain at the top of the fader: 2, or +6 dB over the notes as synthesized. Their loudest, the accented
 * ones, peak near −7 dBFS, and only one note sounds at a time, so even the top stays clear of clipping
 * without a limiter, which would delay the notes behind the highlights and the metronome.
 */
export const maxVolumeGain = 2;

/** The fader's step for the arrow keys and the mouse wheel, and its larger step for Page Up and Page Down. */
export const volumeStep = 5;
export const volumeBigStep = 20;

let level = defaultVolume;

export function loadVolume(): number {
  return level;
}

export function saveVolume(value: number): number {
  level = clampVolume(value);
  return level;
}

/**
 * The metronome's level, on the same scale and curve, set in the metronome options. It starts at 50%, the
 * clicks as synthesized, since they already cut through. Like the instrument volume, it lasts the session.
 */
export const defaultMetronomeVolume = 50;

let metronomeLevel = defaultMetronomeVolume;

export function loadMetronomeVolume(): number {
  return metronomeLevel;
}

export function saveMetronomeVolume(value: number): number {
  metronomeLevel = clampVolume(value);
  return metronomeLevel;
}

export function clampVolume(value: number): number {
  return Number.isFinite(value) ? Math.round(Math.max(0, Math.min(100, value))) : defaultVolume;
}

/**
 * The gain for a fader level, in proportion to it: the middle (50%) plays the notes as synthesized, the
 * default (70%) about 3 dB louder, and the top 6 dB louder.
 */
export function volumeGain(value: number): number {
  return (clampVolume(value) / 100) * maxVolumeGain;
}

export function describeVolume(value: number): string {
  const level = clampVolume(value);
  return level === 0 ? "Muted" : `${level}%`;
}
