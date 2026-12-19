import type { Passage } from "./score.js";

interface Layer {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

interface Voice extends Layer {
  startedAt: number;
  offset: number;
  click?: Layer;
  /** The loop this voice repeats, set when it starts before the loop's end. */
  loop?: PlaybackLoop;
  /** Keeps the fades at each repeat scheduled ahead of the context clock. */
  wrapTimer?: ReturnType<typeof setInterval>;
  /** The context time up to which those fades are scheduled. */
  wrapsUntil?: number;
}

/** A stretch of the passage, in seconds, that playback repeats. */
export interface PlaybackLoop {
  start: number;
  end: number;
}

/**
 * Where a voice that started at `offset` has reached after `elapsed` seconds. Inside a loop it wraps from the
 * loop's end back to its start, as the audio does; from before the loop it plays into it first.
 */
export function loopedPosition(offset: number, elapsed: number, loop?: PlaybackLoop): number {
  const raw = offset + Math.max(0, elapsed);
  if (!loop || offset >= loop.end || raw < loop.end) return raw;
  return loop.start + (raw - loop.start) % (loop.end - loop.start);
}

/** The context times at which a voice's loop jumps back to its start, from `from` up to `until`. */
export function loopWrapTimes(startedAt: number, offset: number, loop: PlaybackLoop, from: number, until: number): number[] {
  const length = loop.end - loop.start;
  const first = startedAt + (loop.end - offset);
  const times: number[] = [];
  let index = Math.max(0, Math.ceil((from - first) / length - 1e-9));
  for (let time = first + index * length; time < until; time = first + ++index * length) times.push(time);
  return times;
}

// Each repeat fades the notes out over the last few milliseconds before the jump back and in again after it, so a
// note still ringing at the loop's end doesn't click when it's cut off.
const wrapFadeOut = 0.004;
const wrapFadeIn = 0.002;
// How far ahead those fades are scheduled, and how often more are added.
const wrapHorizon = 60;
const wrapRefreshMs = 20_000;

export interface MetronomeClick {
  time: number;
  /** Accented: higher and louder. */
  downbeat: boolean;
  /** A quieter click between beats. */
  soft?: boolean;
}

/** How often the metronome clicks: on every beat, also halfway between beats, or on every other beat. */
export type ClickSpacing = "beat" | "half" | "double";

/** Which clicks are accented: the first of each bar, none, or every Nth click counted from the start. */
export type ClickAccent = "bar" | "none" | number;

export interface MetronomeSettings {
  clicks: ClickSpacing;
  accent: ClickAccent;
}

export const defaultMetronome: Readonly<MetronomeSettings> = { clicks: "beat", accent: "bar" };

/** Every other beat only works when every bar has an even number of beats, so the clicks stay evenly spaced. */
export function canClickEveryOtherBeat(passage: Passage): boolean {
  return passage.timing.bars.every(bar => bar.beatsPerBar % 2 === 0);
}

// 512 MiB per buffer holds about 46 minutes at 48 kHz, which renders in a few seconds.
const maxAudioBufferBytes = 512 * 1024 * 1024;
const clickSeconds = 0.045;

/** A buffer for the whole passage, played at `speed` (1 is the song's own tempo, 0.5 half as fast). */
function createPassageBuffer(context: BaseAudioContext, passage: Passage, speed: number): AudioBuffer {
  const rate = context.sampleRate;
  const sampleCount = Math.ceil(passage.duration / speed * rate);
  if (sampleCount * Float32Array.BYTES_PER_ELEMENT > maxAudioBufferBytes) {
    throw new RangeError("This animation is too long for playback at the current audio sample rate.");
  }
  return context.createBuffer(1, sampleCount, rate);
}

/**
 * The metronome's clicks, timed exactly like notes that start on the same beats. By default there is one click
 * per notated beat, accented on the first beat of each bar. The settings can click every other beat, add a softer
 * click halfway through each beat, and accent every Nth audible click from the start instead of each bar, which
 * follows a part that cycles against the barlines, like a riff in 3 over bars of 4. An accented in-between click
 * sounds as a full accent.
 */
export function metronomeClicks(passage: Passage, settings: MetronomeSettings = defaultMetronome): MetronomeClick[] {
  const { timing, ticksPerBeat } = passage;
  const step = settings.clicks === "double" && canClickEveryOtherBeat(passage) ? 2 : 1;
  const { accent } = settings;
  const clicks: MetronomeClick[] = [];
  // Every audible click counts toward "every N clicks", the soft ones between beats included.
  let count = 0;
  const add = (tick: number, firstInBar: boolean, between: boolean): void => {
    const downbeat = accent === "bar" ? firstInBar : accent === "none" ? false : count % accent === 0;
    clicks.push({ time: timing.secondsAtTick(tick), downbeat, ...(between && !downbeat ? { soft: true } : {}) });
    count++;
  };
  for (const bar of timing.bars) {
    for (let beat = 0; beat < bar.beatsPerBar; beat += step) {
      const tick = bar.startTick + beat * ticksPerBeat;
      add(tick, beat === 0, false);
      if (settings.clicks === "half") add(tick + ticksPerBeat / 2, false, true);
    }
  }
  return clicks;
}

/** Mixes short sine ticks into the samples. Accented clicks are higher and louder, and soft ones quieter. */
export function writeClicks(samples: Float32Array, rate: number, clicks: readonly MetronomeClick[]): void {
  for (const { time, downbeat, soft } of clicks) {
    const first = Math.round(time * rate);
    const last = Math.min(samples.length, first + Math.round(clickSeconds * rate));
    const angularFrequency = 2 * Math.PI * (downbeat ? 1760 : 1320);
    const level = downbeat ? 0.34 : soft ? 0.1 : 0.24;
    const decay = downbeat ? 0.011 : 0.008;
    for (let sample = first; sample < last; sample++) {
      const elapsed = (sample - first) / rate;
      const attack = Math.min(1, elapsed / 0.0006);
      samples[sample] += level * attack * Math.exp(-elapsed / decay) * Math.sin(angularFrequency * elapsed);
    }
  }
}

function renderClicks(context: BaseAudioContext, passage: Passage, settings: MetronomeSettings, speed: number): AudioBuffer {
  const buffer = createPassageBuffer(context, passage, speed);
  const clicks = metronomeClicks(passage, settings).map(click => ({ ...click, time: click.time / speed }));
  writeClicks(buffer.getChannelData(0), buffer.sampleRate, clicks);
  return buffer;
}

/**
 * The notes as played at a practice speed: each starts and ends later in proportion, at its own pitch, and
 * decays as it does at full speed, so a slowed passage sounds like the same instrument played slower.
 */
export function notesAtSpeed(notes: Passage["notes"], speed: number): Passage["notes"] {
  return speed === 1 ? notes : notes.map(note => ({ ...note, start: note.start / speed, end: note.end / speed }));
}

// Below this envelope level a note is inaudible (about -120 dB), so the rest of it is written as silence.
const silentLevel = 1e-6;
// How often the running oscillator and envelopes are recomputed exactly, so rounding can't build up.
const resyncSamples = 1024;

/**
 * Writes the synthesized notes into the samples. Each note is a decaying fundamental with three faster-decaying
 * harmonics, a 5 ms attack, and a 23 ms release, and replaces whatever an earlier note left in its span.
 *
 * Calling `Math.sin` and `Math.exp` for every sample made a five-minute song take seconds to render. Instead the
 * oscillator turns by a fixed rotation each sample, the harmonics come from the fundamental's sine by
 * multiple-angle identities, and each envelope shrinks by a fixed factor. Every 1024 samples they are recomputed
 * exactly, which keeps the result within about a millionth of the direct formula.
 */
export function writeNotes(
  samples: Float32Array, rate: number, notes: Passage["notes"], from = 0, to = notes.length,
): void {
  const attackSamples = rate * 0.005;
  const releaseSamples = rate * 0.023;
  // Per-sample decay factors for the fundamental and the 2nd, 3rd, and 5th harmonics.
  const decay1 = Math.exp(-3.7 / rate);
  const decay2 = Math.exp(-7 / rate);
  const decay3 = Math.exp(-12 / rate);
  const decay5 = Math.exp(-25 / rate);
  for (let index = from; index < to; index++) {
    const note = notes[index];
    const first = Math.round(note.start * rate);
    const last = Math.min(samples.length, Math.round(note.end * rate));
    const step = 2 * Math.PI * note.frequency / rate;
    const cosStep = Math.cos(step);
    const sinStep = Math.sin(step);
    const accent = note.downbeat ? 0.47 : 0.37;
    let sin = 0;
    let cos = 1;
    let level1 = 0.72;
    let level2 = 0.36;
    let level3 = 0.2;
    let level5 = 0.1;
    for (let sample = first; sample < last; sample++) {
      const elapsed = sample - first;
      if (elapsed % resyncSamples === 0 && elapsed > 0) {
        const time = elapsed / rate;
        sin = Math.sin(step * elapsed);
        cos = Math.cos(step * elapsed);
        level1 = 0.72 * Math.exp(-3.7 * time);
        level2 = 0.36 * Math.exp(-7 * time);
        level3 = 0.2 * Math.exp(-12 * time);
        level5 = 0.1 * Math.exp(-25 * time);
      }
      // The harmonics start smaller and fade faster, so the fundamental's level bounds the whole note.
      if (level1 < silentLevel) {
        samples.fill(0, sample, last);
        break;
      }
      const square = sin * sin;
      const sin2 = 2 * sin * cos;
      const sin3 = sin * (3 - 4 * square);
      const sin5 = sin * (5 - 20 * square + 16 * square * square);
      const attack = Math.min(1, elapsed / attackSamples);
      const release = Math.min(1, (last - sample) / releaseSamples);
      samples[sample] = accent * attack * release * (sin * level1 + sin2 * level2 + sin3 * level3 + sin5 * level5);
      const nextSin = sin * cosStep + cos * sinStep;
      cos = cos * cosStep - sin * sinStep;
      sin = nextSin;
      level1 *= decay1;
      level2 *= decay2;
      level3 *= decay3;
      level5 *= decay5;
    }
  }
}

// Rendering works in slices this long, then lets the page draw, so a progress display stays smooth.
const renderSliceMs = 8;

/** Renders the notes a slice at a time, reporting progress. Returns nothing if `cancelled` says to stop. */
async function renderAudio(
  context: BaseAudioContext, passage: Passage, speed: number, onProgress: (fraction: number) => void, cancelled: () => boolean,
): Promise<AudioBuffer | undefined> {
  const buffer = createPassageBuffer(context, passage, speed);
  const samples = buffer.getChannelData(0);
  const notes = notesAtSpeed(passage.notes, speed);
  const duration = passage.duration / speed;
  let index = 0;
  while (index < notes.length) {
    const sliceEnd = performance.now() + renderSliceMs;
    do {
      writeNotes(samples, buffer.sampleRate, notes, index, index + 1);
      index++;
    } while (index < notes.length && performance.now() < sliceEnd);
    if (index < notes.length) {
      onProgress(notes[index].start / duration);
      await new Promise(resolve => setTimeout(resolve));
      if (cancelled()) return undefined;
    }
  }
  return buffer;
}

export class PassagePlayer {
  private context?: AudioContext;
  private buffer?: AudioBuffer;
  private clickBuffer?: AudioBuffer;
  private voice?: Voice;
  private pausedAt = 0;
  private playRequest = 0;
  private metronome = false;
  /** The instruments' gain, 0 to 2 (+6 dB). The metronome doesn't pass through it. */
  private volume = 1;
  private output?: GainNode;
  /** The metronome's own gain, 0 to 2, separate from its on/off switch. */
  private clickVolume = 1;
  private clickOutput?: GainNode;
  private clickSettings: MetronomeSettings = defaultMetronome;
  private loop?: PlaybackLoop;
  /**
   * The practice speed, 1 for the song's own tempo. The buffers are rendered at it, so they run in "audio time",
   * `1 / speed` times as long as the song. Positions outside the player stay in song time.
   */
  private speed = 1;
  /** Bumped when the speed changes, so a render still in progress for the old speed is dropped. */
  private renderGeneration = 0;
  private rendering?: Promise<void>;
  /** A single note sounding from a step through the passage while paused. */
  private audition?: { source: AudioBufferSourceNode; gain: GainNode };
  /** Bumped by each step and anything that stops one, so a step still starting is dropped. */
  private auditionRequest = 0;
  private disposed = false;

  constructor(private readonly passage: Passage, private readonly onFinish: () => void) {}

  get playing(): boolean {
    return this.voice !== undefined;
  }

  /** Whether the next play has to render audio first, which can take a moment for a long animation. */
  get needsRender(): boolean {
    return !this.buffer || (this.metronome && !this.clickBuffer);
  }

  /**
   * Renders the audio ahead of playing, reporting progress from 0 to 1 while the page stays responsive. Playing
   * renders anything still missing itself, so this is only needed to show progress.
   */
  prepare(onProgress: (fraction: number) => void = () => {}): Promise<void> {
    if (!this.needsRender) return Promise.resolve();
    if (!this.rendering) {
      // A render for an earlier speed may finish after this one starts, so only clear the one in progress.
      const rendering: Promise<void> = this.render(onProgress).finally(() => {
        if (this.rendering === rendering) this.rendering = undefined;
      });
      this.rendering = rendering;
    }
    return this.rendering;
  }

  private async render(onProgress: (fraction: number) => void): Promise<void> {
    const context = this.context ??= new AudioContext();
    const generation = this.renderGeneration;
    const stale = (): boolean => this.disposed || generation !== this.renderGeneration;
    if (!this.buffer) {
      const buffer = await renderAudio(context, this.passage, this.speed, onProgress, stale);
      if (!buffer || stale()) return;
      this.buffer = buffer;
    }
    if (this.metronome && !stale()) this.clickBuffer ??= renderClicks(context, this.passage, this.clickSettings, this.speed);
  }

  /** Where playback is, in song time. */
  get position(): number {
    if (!this.voice || !this.context) return this.pausedAt;
    return Math.min(this.passage.duration, this.audioPosition(this.voice, this.context.currentTime) * this.speed);
  }

  /** Where a voice has reached in its buffer at a context time, in audio time. */
  private audioPosition(voice: Voice, time: number): number {
    return loopedPosition(voice.offset, time - voice.startedAt, voice.loop);
  }

  /**
   * Sets the practice speed, 1 for the song's own tempo. The audio has to be rendered again at the new speed, so
   * playback stops at the current position; returns whether it was playing, for the caller to play again (which
   * shows the render's progress on a long animation).
   */
  setSpeed(speed: number): boolean {
    const next = Math.max(0.25, Math.min(1.5, speed));
    if (next === this.speed) return false;
    const wasPlaying = this.voice !== undefined;
    this.pause();
    this.speed = next;
    this.renderGeneration++;
    this.rendering = undefined;
    this.buffer = undefined;
    this.clickBuffer = undefined;
    return wasPlaying;
  }

  /**
   * Sets the stretch that playback repeats, or none. While playing, the change takes effect from the current
   * position: from inside or before the loop, playback repeats it; from after it, playback runs on to the end.
   */
  setLoop(loop: PlaybackLoop | undefined): void {
    const next = loop && loop.end > loop.start ? { start: Math.max(0, loop.start), end: Math.min(this.passage.duration, loop.end) } : undefined;
    if (next?.start === this.loop?.start && next?.end === this.loop?.end) return;
    this.loop = next;
    if (this.voice) this.seek(this.position);
  }

  async play(): Promise<void> {
    if (this.voice) return;
    const request = ++this.playRequest;
    const context = this.context ??= new AudioContext();
    if (context.state !== "running") await context.resume();
    if (request !== this.playRequest) return;
    if (context.state !== "running") throw new Error("The audio device is unavailable.");
    if (this.pausedAt >= this.passage.duration) this.pausedAt = 0;
    // Like a DAW's loop: Play from past the loop starts at the loop's start.
    if (this.loop && this.pausedAt >= this.loop.end) this.pausedAt = this.loop.start;
    await this.prepare();
    if (request !== this.playRequest || this.disposed || !this.buffer) return;
    this.startVoice(context, this.buffer);
  }

  pause(): void {
    ++this.playRequest;
    this.pausedAt = this.position;
    this.stopVoice();
    this.stopAudition();
  }

  /**
   * Sounds one stretch of the passage while paused, from `start` to `end` in song time: the note a step landed on,
   * at the practice speed and volume, with no metronome. A later step, Play, or a seek cuts it off. Resolves to
   * whether it started, which it doesn't if playback started or another step came first.
   */
  async auditionSpan(start: number, end: number): Promise<boolean> {
    if (this.voice) return false;
    this.stopAudition();
    const request = this.auditionRequest;
    const context = this.context ??= new AudioContext();
    if (context.state !== "running") await context.resume();
    await this.prepare();
    const buffer = this.buffer;
    if (request !== this.auditionRequest || this.voice || this.disposed || !buffer || context.state !== "running") return false;
    const offset = Math.max(0, start / this.speed);
    const length = Math.min(buffer.duration - offset, Math.max(0, end - start) / this.speed);
    if (length <= 0) return false;
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.connect(gain).connect(this.instrumentOutput(context));
    const now = context.currentTime;
    // The note's own attack is in the buffer. A short fade at the end keeps a cut-off note from clicking.
    const fade = Math.min(0.006, length / 2);
    gain.gain.setValueAtTime(1, now);
    gain.gain.setValueAtTime(1, now + length - fade);
    gain.gain.linearRampToValueAtTime(0, now + length);
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      if (this.audition?.source === source) this.audition = undefined;
    };
    source.start(now, offset);
    source.stop(now + length + 0.005);
    this.audition = { source, gain };
    return true;
  }

  private stopAudition(): void {
    ++this.auditionRequest;
    const audition = this.audition;
    const context = this.context;
    this.audition = undefined;
    if (!audition || !context) return;
    const now = context.currentTime;
    audition.gain.gain.cancelAndHoldAtTime(now);
    audition.gain.gain.setTargetAtTime(0, now, 0.002);
    audition.source.stop(now + 0.01);
  }

  seek(position: number): void {
    const resume = this.voice !== undefined;
    this.pause();
    this.pausedAt = Math.max(0, Math.min(this.passage.duration, position));
    if (resume && this.context && this.buffer && this.pausedAt < this.passage.duration) {
      this.startVoice(this.context, this.buffer);
    }
  }

  /** Turns the click track on or off without interrupting playback. */
  setMetronome(enabled: boolean): void {
    this.metronome = enabled;
    const voice = this.voice;
    const context = this.context;
    if (!voice || !context) return;
    if (voice.click) {
      const now = context.currentTime;
      voice.click.gain.gain.cancelAndHoldAtTime(now);
      voice.click.gain.gain.setTargetAtTime(enabled ? 1 : 0, now, 0.004);
    } else if (enabled) {
      // Schedule slightly ahead so the click track joins at the exact sample the notes have reached.
      this.startClicks(context, voice, context.currentTime + 0.03);
    }
  }

  /** Sets the instruments' gain (0 to 2) without interrupting playback. The metronome keeps its own. */
  setVolume(gain: number): void {
    this.volume = Math.max(0, Math.min(2, gain));
    const context = this.context;
    if (!this.output || !context) return;
    // A short glide, so dragging the fader doesn't click.
    const now = context.currentTime;
    this.output.gain.cancelAndHoldAtTime(now);
    this.output.gain.setTargetAtTime(this.volume, now, 0.015);
  }

  /** Sets the metronome's gain (0 to 2) without interrupting playback. */
  setClickVolume(gain: number): void {
    this.clickVolume = Math.max(0, Math.min(2, gain));
    const context = this.context;
    if (!this.clickOutput || !context) return;
    const now = context.currentTime;
    this.clickOutput.gain.cancelAndHoldAtTime(now);
    this.clickOutput.gain.setTargetAtTime(this.clickVolume, now, 0.015);
  }

  /** Changes how the metronome clicks. While playing, the new clicks take over at the current position. */
  setClickSettings(settings: MetronomeSettings): void {
    this.clickSettings = settings;
    this.clickBuffer = undefined;
    const voice = this.voice;
    const context = this.context;
    if (!voice || !context || !voice.click) return;
    // Hand over to the new click track a moment ahead, at the same instant on the context clock.
    const when = context.currentTime + 0.03;
    voice.click.source.stop(when);
    voice.click = undefined;
    this.startClicks(context, voice, when);
  }

  dispose(): void {
    this.disposed = true;
    this.pause();
    const context = this.context;
    this.context = undefined;
    this.output = undefined;
    this.clickOutput = undefined;
    this.buffer = undefined;
    this.clickBuffer = undefined;
    if (context) void context.close().catch(error => console.error("Could not close the audio device.", error));
  }

  private startVoice(context: AudioContext, buffer: AudioBuffer): void {
    this.stopAudition();
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.connect(gain).connect(this.instrumentOutput(context));
    const startedAt = context.currentTime;
    gain.gain.setValueAtTime(0, startedAt);
    gain.gain.linearRampToValueAtTime(1, startedAt + 0.008);
    const voice: Voice = { source, gain, startedAt, offset: this.pausedAt / this.speed };
    // A voice that starts past the loop plays on to the end, as in a DAW.
    if (this.loop && this.pausedAt < this.loop.end) {
      voice.loop = { start: this.loop.start / this.speed, end: this.loop.end / this.speed };
      this.loopSource(source, voice.loop);
      this.scheduleWraps(context, voice);
      voice.wrapTimer = setInterval(() => this.scheduleWraps(context, voice), wrapRefreshMs);
    }
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      if (this.voice !== voice) return;
      this.voice = undefined;
      this.pausedAt = this.passage.duration;
      this.onFinish();
    };
    source.start(startedAt, voice.offset);
    this.voice = voice;
    // Once the click track exists, start it with every voice so toggling it is instant.
    if (this.metronome || this.clickBuffer) this.startClicks(context, voice, startedAt);
  }

  private loopSource(source: AudioBufferSourceNode, loop: PlaybackLoop): void {
    source.loop = true;
    source.loopStart = loop.start;
    source.loopEnd = loop.end;
  }

  /** Schedules the short fades around each of the voice's repeats, up to a minute ahead. */
  private scheduleWraps(context: AudioContext, voice: Voice): void {
    if (!voice.loop || this.voice !== voice) return;
    const from = voice.wrapsUntil ?? context.currentTime;
    const until = context.currentTime + wrapHorizon;
    const gain = voice.gain.gain;
    for (const time of loopWrapTimes(voice.startedAt, voice.offset, voice.loop, from, until)) {
      gain.setValueAtTime(1, Math.max(voice.startedAt + 0.008, time - wrapFadeOut));
      gain.linearRampToValueAtTime(0, time);
      gain.linearRampToValueAtTime(1, time + wrapFadeIn);
    }
    voice.wrapsUntil = until;
  }

  /** The instruments' volume stage, shared by every voice on this context. */
  private instrumentOutput(context: AudioContext): GainNode {
    if (!this.output) {
      this.output = context.createGain();
      this.output.gain.value = this.volume;
      this.output.connect(context.destination);
    }
    return this.output;
  }

  /** The metronome's volume stage, shared by every click track on this context. */
  private metronomeOutput(context: AudioContext): GainNode {
    if (!this.clickOutput) {
      this.clickOutput = context.createGain();
      this.clickOutput.gain.value = this.clickVolume;
      this.clickOutput.connect(context.destination);
    }
    return this.clickOutput;
  }

  private startClicks(context: AudioContext, voice: Voice, when: number): void {
    const buffer = this.clickBuffer ??= renderClicks(context, this.passage, this.clickSettings, this.speed);
    // Both sources run on the context clock, so equal positions at equal times stay sample-aligned.
    const offset = this.audioPosition(voice, when);
    if (offset >= buffer.duration) return;
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    // The clicks repeat with the notes, so they stay on the same samples through every pass.
    if (voice.loop) this.loopSource(source, voice.loop);
    gain.gain.value = this.metronome ? 1 : 0;
    source.connect(gain).connect(this.metronomeOutput(context));
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
    };
    source.start(when, offset);
    voice.click = { source, gain };
  }

  private stopVoice(): void {
    const voice = this.voice;
    const context = this.context;
    if (!voice || !context) return;
    this.voice = undefined;
    clearInterval(voice.wrapTimer);
    const now = context.currentTime;
    for (const layer of voice.click ? [voice, voice.click] : [voice]) {
      layer.gain.gain.cancelAndHoldAtTime(now);
      layer.gain.gain.setTargetAtTime(0, now, 0.003);
      layer.source.stop(now + 0.012);
    }
  }
}
