import { describeLoop, gridUnitAt, loopFromDrag, moveLoop, resizeLoop, type LoopRange } from "./loop-range.js";
import type { Passage } from "./score.js";

export interface LoopBandOptions {
  passage: Passage;
  /** The thin strip above the bar ruler where the loop is drawn and dragged. */
  band: HTMLElement;
  /** The loop's bar in the band, with an edge handle at each end. */
  region: HTMLElement;
  /** A tint and edge lines down through the ruler and sections while the loop is on. */
  shade: HTMLElement;
  signal: AbortSignal;
  loop(): LoopRange | undefined;
  /** Sets a new range from a drag, turning the loop on. */
  set(range: [number, number]): void;
  /** Turns the loop on or off, keeping its range. */
  toggle(): void;
  openMenu(x: number, y: number): void;
}

export interface LoopBand {
  show(loop: LoopRange | undefined): void;
}

// A press that moves less than this is a click.
const dragThreshold = 3;

/**
 * The loop band above the bar ruler, like Logic's cycle area. Drag across it to mark a loop, which turns it on,
 * snapping to barlines (beats with Shift). Drag the loop's middle to move it or an edge to resize it. A click
 * turns the loop on or off, or loops the bar clicked when there's no loop yet. Right-click for options.
 */
export function mountLoopBand(options: LoopBandOptions): LoopBand {
  const { passage, band, region, shade, signal } = options;
  const { timing } = passage;

  function place(element: HTMLElement, [start, end]: readonly [number, number]): void {
    element.style.left = `${100 * timing.secondsAtTick(start) / passage.duration}%`;
    element.style.right = `${100 * (1 - timing.secondsAtTick(end) / passage.duration)}%`;
  }

  function show(loop: LoopRange | undefined, preview?: readonly [number, number]): void {
    const range = preview ?? (loop && [loop.startTick, loop.endTick] as const);
    region.hidden = !range;
    shade.hidden = !(preview || loop?.enabled);
    if (!range) {
      band.title = "Drag to set a loop";
      return;
    }
    place(region, range);
    place(shade, range);
    const on = Boolean(preview || loop?.enabled);
    region.dataset.state = on ? "on" : "off";
    const where = describeLoop(passage, range[0], range[1]);
    band.title = `Loop ${on ? "on" : "off"}: ${where}\nClick to turn ${on ? "off" : "on"} · drag to set a new loop · right-click for options`;
    region.title = `${where}\nDrag to move · drag an edge to resize · click to turn ${on ? "off" : "on"}`;
    if (preview) region.dataset.position = where;
    else delete region.dataset.position;
  }

  const secondsAt = (clientX: number): number => {
    const box = band.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - box.left) / box.width)) * passage.duration;
  };

  band.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    event.preventDefault();
    band.setPointerCapture(event.pointerId);
    const loop = options.loop();
    const target = event.target instanceof Element ? event.target : undefined;
    const edge = loop && target?.closest<HTMLElement>(".loop-edge")?.dataset.edge as "start" | "end" | undefined;
    const onRegion = Boolean(loop && target?.closest(".loop-region"));
    const startX = event.clientX;
    const startSeconds = secondsAt(startX);
    // Where in the loop it was grabbed, so a move keeps the loop under the pointer.
    const grabOffset = loop ? startSeconds - timing.secondsAtTick(loop.startTick) : 0;
    let moved = false;
    let range: [number, number] | undefined;

    const move = (moveEvent: PointerEvent): void => {
      if (!moved && Math.abs(moveEvent.clientX - startX) < dragThreshold) return;
      moved = true;
      const seconds = secondsAt(moveEvent.clientX);
      const byBeat = moveEvent.shiftKey;
      if (loop && edge) range = resizeLoop(passage, [loop.startTick, loop.endTick], edge, seconds, byBeat);
      else if (loop && onRegion) range = moveLoop(passage, [loop.startTick, loop.endTick], seconds - grabOffset, byBeat);
      else range = loopFromDrag(passage, startSeconds, seconds, byBeat);
      band.classList.add("dragging");
      show(loop, range);
    };
    const finish = (keep: boolean): void => {
      drag.abort();
      band.classList.remove("dragging");
      if (keep && !moved) {
        if (loop) options.toggle();
        else options.set(gridUnitAt(passage, timing.tickAtSeconds(startSeconds), event.shiftKey));
      } else if (keep && range) options.set(range);
      else show(options.loop());
    };
    const drag = new AbortController();
    band.addEventListener("pointermove", move, { signal: drag.signal });
    band.addEventListener("pointerup", () => finish(true), { signal: drag.signal });
    band.addEventListener("pointercancel", () => finish(false), { signal: drag.signal });
    window.addEventListener("keydown", keyEvent => {
      if (keyEvent.key !== "Escape") return;
      keyEvent.preventDefault();
      finish(false);
    }, { signal: drag.signal });
    signal.addEventListener("abort", () => drag.abort(), { signal: drag.signal });
  }, { signal });

  band.addEventListener("contextmenu", event => {
    event.preventDefault();
    options.openMenu(event.clientX, event.clientY);
  }, { signal });

  band.removeAttribute("aria-disabled");
  return { show: loop => show(loop) };
}
