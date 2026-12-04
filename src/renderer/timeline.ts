import type { Passage } from "./score.js";

export interface TimelineOptions {
  passage: Passage;
  ruler: HTMLElement;
  playhead: HTMLElement;
  signal: AbortSignal;
  seek(seconds: number): void;
  /** Pauses for a drag on the ruler, returning whether playback was running. */
  pause(): boolean;
  play(): void;
}

export interface Timeline {
  /** Moves the playhead line and updates the ruler's spoken position. */
  update(position: number): void;
}

/** "Bar 44, beat 1" for a position in seconds, counting from bar 1, beat 1. */
export function describePosition(passage: Passage, position: number): { bar: number; beat: number } {
  const beatDuration = passage.barDuration / passage.beatsPerBar;
  const beats = Math.max(0, position) / beatDuration + 1e-8;
  const bar = Math.min(passage.bars.length, Math.floor(beats / passage.beatsPerBar) + 1);
  const beat = Math.min(passage.beatsPerBar, Math.floor(beats - (bar - 1) * passage.beatsPerBar) + 1);
  return { bar, beat };
}

function formatTime(seconds: number): string {
  const total = Math.floor(seconds + 0.001);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/**
 * The DAW-style timeline: a bar ruler with a playhead line that runs down through the section strip. Clicking or
 * dragging on the ruler moves the playhead to the nearest barline, the nearest beat with Shift, or exactly where
 * the pointer is with Alt. Arrow keys step by a bar, or a beat with Shift; Home and End go to the start and end.
 */
export function mountTimeline(options: TimelineOptions): Timeline {
  const { passage, ruler, playhead, signal } = options;
  const bars = passage.bars.length;
  const beatDuration = passage.barDuration / passage.beatsPerBar;
  let position = 0;
  let shownLeft = "";
  let shownText = "";
  let drawnWidth = -1;

  function drawRuler(): void {
    const width = ruler.clientWidth;
    if (width === drawnWidth) return;
    drawnWidth = width;
    const barWidth = width / bars;
    // Thin the ticks and numbers so they never crowd: a tick at least every 4 px and a number every 30 px.
    const steps = [1, 2, 4, 8, 16, 32, 64, 128, 256];
    const tickStep = steps.find(step => step * barWidth >= 4) ?? 512;
    const labelStep = steps.find(step => step >= tickStep && step * barWidth >= 30) ?? 512;
    const marks = document.createDocumentFragment();
    for (let bar = 0; bar < bars; bar += tickStep) {
      const left = `${100 * bar / bars}%`;
      const tick = document.createElement("div");
      tick.className = bar % labelStep === 0 ? "ruler-tick major" : "ruler-tick";
      tick.style.left = left;
      marks.append(tick);
      if (bar % labelStep !== 0) continue;
      const label = document.createElement("span");
      // A number near the right edge sits left of its tick, so it isn't cut off.
      label.className = (bars - bar) * barWidth < 24 ? "ruler-label end" : "ruler-label";
      label.style.left = left;
      label.textContent = String(bar + 1);
      marks.append(label);
    }
    ruler.replaceChildren(marks);
  }

  function update(seconds: number): void {
    position = seconds;
    const left = `${(100 * Math.min(1, Math.max(0, seconds / passage.duration))).toFixed(3)}%`;
    if (left !== shownLeft) {
      shownLeft = left;
      playhead.style.left = left;
    }
    const { bar, beat } = describePosition(passage, seconds);
    const text = `Bar ${bar}, beat ${beat}, ${formatTime(seconds)} of ${formatTime(passage.duration)}`;
    if (text !== shownText) {
      shownText = text;
      ruler.setAttribute("aria-valuenow", seconds.toFixed(1));
      ruler.setAttribute("aria-valuetext", text);
    }
  }

  /** The nearest barline (or beat, or exact point) to a pointer on the ruler. */
  function pointerPosition(event: PointerEvent): number {
    const box = ruler.getBoundingClientRect();
    const raw = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * passage.duration;
    if (event.altKey) return raw;
    const unit = event.shiftKey ? beatDuration : passage.barDuration;
    return Math.min(passage.duration, Math.round(raw / unit) * unit);
  }

  ruler.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    event.preventDefault();
    // Take keyboard focus for the arrow keys without drawing the keyboard focus ring after a click.
    ruler.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
    ruler.setPointerCapture(event.pointerId);
    const resume = options.pause();
    options.seek(pointerPosition(event));
    const drag = new AbortController();
    const finish = (): void => {
      drag.abort();
      if (resume && position < passage.duration) options.play();
    };
    ruler.addEventListener("pointermove", moveEvent => options.seek(pointerPosition(moveEvent)), { signal: drag.signal });
    ruler.addEventListener("pointerup", finish, { signal: drag.signal });
    ruler.addEventListener("pointercancel", finish, { signal: drag.signal });
    signal.addEventListener("abort", () => drag.abort(), { signal: drag.signal });
  }, { signal });

  ruler.addEventListener("keydown", event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const unit = event.shiftKey ? beatDuration : passage.barDuration;
    // Step to the previous or next grid line, so a playhead between lines lands on one.
    const at = position / unit;
    let target: number;
    if (event.key === "ArrowLeft") target = (Math.ceil(at - 1e-6) - 1) * unit;
    else if (event.key === "ArrowRight") target = (Math.floor(at + 1e-6) + 1) * unit;
    else if (event.key === "Home") target = 0;
    else if (event.key === "End") target = (bars - 1) * passage.barDuration;
    else return;
    event.preventDefault();
    options.seek(Math.min((bars - 1) * passage.barDuration + passage.barDuration - beatDuration, Math.max(0, target)));
  }, { signal });

  const resize = new ResizeObserver(drawRuler);
  resize.observe(ruler);
  signal.addEventListener("abort", () => resize.disconnect());

  ruler.tabIndex = 0;
  ruler.removeAttribute("aria-disabled");
  ruler.setAttribute("aria-valuemin", "0");
  ruler.setAttribute("aria-valuemax", passage.duration.toFixed(1));
  playhead.hidden = false;
  drawnWidth = -1;
  drawRuler();
  update(0);
  return { update };
}
