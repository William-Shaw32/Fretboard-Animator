/**
 * Practice speed: a percentage of the song's tempo, for slowing a passage down (or pushing it a little faster)
 * while learning it. It never changes the score or the Tempo readout, which keep the song's own BPM. Like the loop
 * and the metronome options, it's remembered per animation for the session only.
 */

export const defaultSpeed = 100;
export const minSpeed = 25;
export const maxSpeed = 150;
/** Speeds land on multiples of this. */
export const speedStep = 5;
/** The marks along the slider. */
export const speedMarks: readonly number[] = [25, 50, 75, 100, 125, 150];

// Keyed by the animation's identity, which tempo and section edits keep.
const sessionSpeeds = new Map<string, number>();

/** A speed on the slider's scale: a multiple of 5 from 25 to 150. Anything unreadable is full speed. */
export function clampSpeed(value: number): number {
  if (!Number.isFinite(value)) return defaultSpeed;
  return Math.max(minSpeed, Math.min(maxSpeed, Math.round(value / speedStep) * speedStep));
}

export function loadSpeed(key: string): number {
  return sessionSpeeds.get(key) ?? defaultSpeed;
}

export function saveSpeed(key: string, value: number): number {
  const speed = clampSpeed(value);
  if (speed === defaultSpeed) sessionSpeeds.delete(key);
  else sessionSpeeds.set(key, speed);
  return speed;
}

/** Where a speed sits along the slider, from 0 at 25% to 1 at 150%. */
export function speedFraction(value: number): number {
  return (clampSpeed(value) - minSpeed) / (maxSpeed - minSpeed);
}

/** The speed at a point along the slider, snapped to the nearest step. */
export function speedAtFraction(fraction: number): number {
  return clampSpeed(minSpeed + Math.max(0, Math.min(1, fraction)) * (maxSpeed - minSpeed));
}
