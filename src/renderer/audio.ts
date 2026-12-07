import type { Passage } from "./score.js";

interface Layer {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

interface Voice extends Layer {
  startedAt: number;
  offset: number;
  click?: Layer;
}

export interface MetronomeClick {
  time: number;
  downbeat: boolean;
}

// 512 MiB per buffer holds about 46 minutes at 48 kHz, which renders in a few seconds.
const maxAudioBufferBytes = 512 * 1024 * 1024;
const clickSeconds = 0.045;

function createPassageBuffer(context: BaseAudioContext, passage: Passage): AudioBuffer {
  const rate = context.sampleRate;
  const sampleCount = Math.ceil(passage.duration * rate);
  if (sampleCount * Float32Array.BYTES_PER_ELEMENT > maxAudioBufferBytes) {
    throw new RangeError("This animation is too long for playback at the current audio sample rate.");
  }
  return context.createBuffer(1, sampleCount, rate);
}

/** One click per notated pulse, timed exactly like a note that starts on that pulse. */
export function metronomeClicks(passage: Passage): MetronomeClick[] {
  const { timing, ticksPerBeat } = passage;
  return timing.bars.flatMap(bar => Array.from({ length: bar.beatsPerBar }, (_, beat) => ({
    time: timing.secondsAtTick(bar.startTick + beat * ticksPerBeat),
    downbeat: beat === 0,
  })));
}

/** Mixes short sine ticks into the samples. The first beat of each bar is higher and louder. */
export function writeClicks(samples: Float32Array, rate: number, clicks: readonly MetronomeClick[]): void {
  for (const { time, downbeat } of clicks) {
    const first = Math.round(time * rate);
    const last = Math.min(samples.length, first + Math.round(clickSeconds * rate));
    const angularFrequency = 2 * Math.PI * (downbeat ? 1760 : 1320);
    const level = downbeat ? 0.34 : 0.24;
    const decay = downbeat ? 0.011 : 0.008;
    for (let sample = first; sample < last; sample++) {
      const elapsed = (sample - first) / rate;
      const attack = Math.min(1, elapsed / 0.0006);
      samples[sample] += level * attack * Math.exp(-elapsed / decay) * Math.sin(angularFrequency * elapsed);
    }
  }
}

function renderClicks(context: BaseAudioContext, passage: Passage): AudioBuffer {
  const buffer = createPassageBuffer(context, passage);
  writeClicks(buffer.getChannelData(0), buffer.sampleRate, metronomeClicks(passage));
  return buffer;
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
  context: BaseAudioContext, passage: Passage, onProgress: (fraction: number) => void, cancelled: () => boolean,
): Promise<AudioBuffer | undefined> {
  const buffer = createPassageBuffer(context, passage);
  const samples = buffer.getChannelData(0);
  const { notes, duration } = passage;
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
  private rendering?: Promise<void>;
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
    return this.rendering ??= this.render(onProgress).finally(() => { this.rendering = undefined; });
  }

  private async render(onProgress: (fraction: number) => void): Promise<void> {
    const context = this.context ??= new AudioContext();
    if (!this.buffer) {
      const buffer = await renderAudio(context, this.passage, onProgress, () => this.disposed);
      if (!buffer) return;
      this.buffer = buffer;
    }
    if (this.metronome && !this.disposed) this.clickBuffer ??= renderClicks(context, this.passage);
  }

  get position(): number {
    if (!this.voice || !this.context) return this.pausedAt;
    const { offset, startedAt } = this.voice;
    return Math.min(this.passage.duration, offset + Math.max(0, this.context.currentTime - startedAt));
  }

  async play(): Promise<void> {
    if (this.voice) return;
    const request = ++this.playRequest;
    const context = this.context ??= new AudioContext();
    if (context.state !== "running") await context.resume();
    if (request !== this.playRequest) return;
    if (context.state !== "running") throw new Error("The audio device is unavailable.");
    if (this.pausedAt >= this.passage.duration) this.pausedAt = 0;
    await this.prepare();
    if (request !== this.playRequest || this.disposed || !this.buffer) return;
    this.startVoice(context, this.buffer);
  }

  pause(): void {
    ++this.playRequest;
    this.pausedAt = this.position;
    this.stopVoice();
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

  dispose(): void {
    this.disposed = true;
    this.pause();
    const context = this.context;
    this.context = undefined;
    this.buffer = undefined;
    this.clickBuffer = undefined;
    if (context) void context.close().catch(error => console.error("Could not close the audio device.", error));
  }

  private startVoice(context: AudioContext, buffer: AudioBuffer): void {
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.connect(gain).connect(context.destination);
    const startedAt = context.currentTime;
    gain.gain.setValueAtTime(0, startedAt);
    gain.gain.linearRampToValueAtTime(1, startedAt + 0.008);
    const voice: Voice = { source, gain, startedAt, offset: this.pausedAt };
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      if (this.voice !== voice) return;
      this.voice = undefined;
      this.pausedAt = this.passage.duration;
      this.onFinish();
    };
    source.start(startedAt, this.pausedAt);
    this.voice = voice;
    // Once the click track exists, start it with every voice so toggling it is instant.
    if (this.metronome || this.clickBuffer) this.startClicks(context, voice, startedAt);
  }

  private startClicks(context: AudioContext, voice: Voice, when: number): void {
    const buffer = this.clickBuffer ??= renderClicks(context, this.passage);
    // Both sources run on the context clock, so equal positions at equal times stay sample-aligned.
    const offset = voice.offset + (when - voice.startedAt);
    if (offset >= buffer.duration) return;
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    gain.gain.value = this.metronome ? 1 : 0;
    source.connect(gain).connect(context.destination);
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
    const now = context.currentTime;
    for (const layer of voice.click ? [voice, voice.click] : [voice]) {
      layer.gain.gain.cancelAndHoldAtTime(now);
      layer.gain.gain.setTargetAtTime(0, now, 0.003);
      layer.source.stop(now + 0.012);
    }
  }
}
