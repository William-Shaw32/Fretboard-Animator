import type { Passage } from "./score.js";

interface Voice {
  source: AudioBufferSourceNode;
  gain: GainNode;
  startedAt: number;
  offset: number;
}

const maxAudioBufferBytes = 128 * 1024 * 1024;

function renderAudio(context: AudioContext, passage: Passage): AudioBuffer {
  const rate = context.sampleRate;
  const sampleCount = Math.ceil(passage.duration * rate);
  if (sampleCount * Float32Array.BYTES_PER_ELEMENT > maxAudioBufferBytes) {
    throw new RangeError("This animation is too long for playback at the current audio sample rate.");
  }
  const buffer = context.createBuffer(1, sampleCount, rate);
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
  private voice?: Voice;
  private pausedAt = 0;
  private playRequest = 0;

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

  dispose(): void {
    this.pause();
    const context = this.context;
    this.context = undefined;
    this.buffer = undefined;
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
    const voice = { source, gain, startedAt, offset: this.pausedAt };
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
  }

  private stopVoice(): void {
    const voice = this.voice;
    const context = this.context;
    if (!voice || !context) return;
    this.voice = undefined;
    const now = context.currentTime;
    voice.gain.gain.cancelAndHoldAtTime(now);
    voice.gain.gain.setTargetAtTime(0, now, 0.003);
    voice.source.stop(now + 0.012);
  }
}
