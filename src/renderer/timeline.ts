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
  return describeTick(passage, passage.timing.tickAtSeconds(position));
}

export function describeTick(passage: Passage, tick: number): { bar: number; beat: number } {
  const index = passage.timing.barIndexAtTick(tick);
  const bar = passage.timing.bars[index];
  const beats = (tick - bar.startTick) / passage.ticksPerBeat;
  return { bar: index + 1, beat: Math.max(1, Math.min(bar.beatsPerBar, Math.floor(beats + 1e-8) + 1)) };
}

export function meterLabel(bar: { numerator?: number; denominator?: number }): string {
  return bar.numerator === undefined ? "" : `${bar.numerator}/${bar.denominator}`;
}

/** A tick on either side of a position, coinciding at an exact bar or beat boundary. */
function gridNeighbors(passage: Passage, tick: number, byBeat: boolean): [number, number] {
  const { timing, ticksPerBeat } = passage;
  const bar = timing.bars[timing.barIndexAtTick(tick)];
  const unit = byBeat ? ticksPerBeat : bar.endTick - bar.startTick;
  const offset = (tick - bar.startTick) / unit;
  const rounded = Math.round(offset);
  const position = Math.abs(tick - (bar.startTick + rounded * unit)) < 1e-7 ? rounded : offset;
  return [bar.startTick + Math.floor(position) * unit, bar.startTick + Math.ceil(position) * unit];
}

/** The nearest legal grid line in elapsed time, even when tempo changes between the two candidates. */
export function snapTick(passage: Passage, seconds: number, byBeat = false,
  from = 0, through = passage.timing.totalTicks): number | undefined {
  if (from > through) return undefined;
  const { timing } = passage;
  const [, first] = gridNeighbors(passage, from, byBeat);
  const [last] = gridNeighbors(passage, through, byBeat);
  if (first > last) return undefined;
  const tick = Math.min(last, Math.max(first, timing.tickAtSeconds(seconds)));
  const [before, after] = gridNeighbors(passage, tick, byBeat);
  return seconds - timing.secondsAtTick(before) < timing.secondsAtTick(after) - seconds ? before : after;
}

/** The next or previous grid line, skipping the current one when the playhead is exactly on it. */
function stepTick(passage: Passage, seconds: number, byBeat: boolean, direction: -1 | 1): number {
  const { timing, ticksPerBeat } = passage;
  const tick = timing.tickAtSeconds(seconds);
  const [before, after] = gridNeighbors(passage, tick, byBeat);
  if (before !== after) return direction < 0 ? before : after;
  if (byBeat) return before + direction * ticksPerBeat;
  const index = timing.barIndexAtTick(tick);
  const bar = timing.bars[index];
  if (direction > 0) return bar.endTick;
  return before > bar.startTick ? bar.startTick : timing.bars[index - 1]?.startTick ?? 0;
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
  const { timing } = passage;
  const { bars } = timing;
  const lastBar = bars[bars.length - 1];
  ruler.classList.toggle("has-meter", bars[0].numerator !== undefined);
  let position = 0;
  let shownLeft = "";
  let shownText = "";
  let drawnWidth = -1;

  function drawRuler(): void {
    const width = ruler.clientWidth;
    if (width === drawnWidth) return;
    drawnWidth = width;
    const barWidth = width / bars.length;
    // Thin the ticks and numbers so they never crowd: a tick at least every 4 px and a number every 30 px.
    const steps = [1, 2, 4, 8, 16, 32, 64, 128, 256];
    const tickStep = steps.find(step => step * barWidth >= 4) ?? 512;
    const labelStep = steps.find(step => step >= tickStep && step * barWidth >= 30) ?? 512;
    const marks = document.createDocumentFragment();
    let lastTickX = -Infinity;
    let lastLabelX = -Infinity;
    let lastMeterX = -Infinity;
    let previousMeter = "";
    for (const [index, bar] of bars.entries()) {
      const meter = meterLabel(bar);
      const meterChange = meter !== previousMeter;
      previousMeter = meter;
      const fraction = bar.startSeconds / passage.duration;
      const x = fraction * width;
      if (!meterChange && (index % tickStep !== 0 || x - lastTickX < 4)) continue;
      lastTickX = x;
      const left = `${100 * fraction}%`;
      const showNumber = (meterChange || index % labelStep === 0) && x - lastLabelX >= 30;
      const tick = document.createElement("div");
      tick.className = showNumber || meterChange ? "ruler-tick major" : "ruler-tick";
      tick.style.left = left;
      marks.append(tick);
      if (showNumber) {
        lastLabelX = x;
        const label = document.createElement("span");
        // A number near the right edge sits left of its tick, so it isn't cut off.
        label.className = width - x < 24 ? "ruler-label end" : "ruler-label";
        label.style.left = left;
        label.textContent = String(index + 1);
        marks.append(label);
      }
      if (meterChange) {
        tick.classList.add("meter-change");
        tick.title = `Bar ${index + 1} · ${meter}`;
        const labelWidth = meter.length * 6 + 7;
        const alignLeft = width - x < labelWidth && x >= labelWidth;
        const labelStart = alignLeft ? x - labelWidth : x;
        if (labelStart < lastMeterX) continue;
        lastMeterX = labelStart + labelWidth;
        const label = document.createElement("span");
        label.className = alignLeft ? "ruler-label ruler-meter end" : "ruler-label ruler-meter";
        label.style.left = left;
        label.textContent = meter;
        marks.append(label);
      }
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
    const meter = meterLabel(bars[bar - 1]);
    const text = `Bar ${bar}, beat ${beat}${meter ? `, ${meter} time` : ""}, ${formatTime(seconds)} of ${formatTime(passage.duration)}`;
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
    return timing.secondsAtTick(snapTick(passage, raw, event.shiftKey) ?? 0);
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
    let target: number;
    if (event.key === "ArrowLeft") target = stepTick(passage, position, event.shiftKey, -1);
    else if (event.key === "ArrowRight") target = stepTick(passage, position, event.shiftKey, 1);
    else if (event.key === "Home") target = 0;
    else if (event.key === "End") target = lastBar.startTick;
    else return;
    event.preventDefault();
    const lastBeat = lastBar.endTick - passage.ticksPerBeat;
    options.seek(timing.secondsAtTick(Math.min(lastBeat, Math.max(0, target))));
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
