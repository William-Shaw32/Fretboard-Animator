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

const maxAudioBufferBytes = 128 * 1024 * 1024;
const clickSeconds = 0.045;

function createPassageBuffer(context: BaseAudioContext, passage: Passage): AudioBuffer {
  const rate = context.sampleRate;
  const sampleCount = Math.ceil(passage.duration * rate);
  if (sampleCount * Float32Array.BYTES_PER_ELEMENT > maxAudioBufferBytes) {
    throw new RangeError("This animation is too long for playback at the current audio sample rate.");
  }
  return context.createBuffer(1, sampleCount, rate);
}

/** One click per tempo beat, timed exactly like a note that starts on that beat. */
export function metronomeClicks(passage: Passage): MetronomeClick[] {
  const tickDuration = 60 / passage.bpm / passage.ticksPerBeat;
  const beats = passage.bars.length * passage.beatsPerBar;
  return Array.from({ length: beats }, (_, beat) => ({
    time: beat * passage.ticksPerBeat * tickDuration,
    downbeat: beat % passage.beatsPerBar === 0,
  }));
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

function renderAudio(context: BaseAudioContext, passage: Passage): AudioBuffer {
  const rate = context.sampleRate;
  const buffer = createPassageBuffer(context, passage);
  const samples = buffer.getChannelData(0);
  for (const note of passage.notes) {
    const first = Math.round(note.start * rate);
    const last = Math.min(samples.length, Math.round(note.end * rate));
    const angularFrequency = 2 * Math.PI * note.frequency;
    const accent = note.downbeat ? 0.47 : 0.37;
    for (let sample = first; sample < last; sample++) {
      const time = (sample - first) / rate;
      const phase = angularFrequency * time;
      const attack = Math.min(1, time / 0.005);
      const release = Math.min(1, (last - sample) / (rate * 0.023));
      const fundamental = Math.sin(phase) * 0.72 * Math.exp(-3.7 * time);
      const harmonics = Math.sin(2 * phase) * 0.36 * Math.exp(-7 * time)
        + Math.sin(3 * phase) * 0.2 * Math.exp(-12 * time)
        + Math.sin(5 * phase) * 0.10 * Math.exp(-25 * time);
      samples[sample] = accent * attack * release * (fundamental + harmonics);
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

  constructor(private readonly passage: Passage, private readonly onFinish: () => void) {}

  get playing(): boolean {
    return this.voice !== undefined;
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
    this.buffer ??= renderAudio(context, this.passage);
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
