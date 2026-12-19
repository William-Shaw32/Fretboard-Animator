import { describeLoop, loopFromDrag, moveLoop, resizeLoop, type LoopRange } from "./loop-range.js";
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
  /**
   * Sets the range from a drag. A newly drawn loop is turned on; moving or resizing one keeps it on or off, as it
   * was (`adjusted`).
   */
  set(range: [number, number], adjusted: boolean): void;
  /** Opens the loop menu at a right-click, `seconds` into the song. */
  openMenu(x: number, y: number, seconds: number): void;
}

export interface LoopBand {
  show(loop: LoopRange | undefined): void;
}

// A press that moves less than this is a click, which does nothing: the band only draws, moves, and resizes.
const dragThreshold = 3;

/**
 * The loop band above the bar ruler, like Logic's cycle area. Drag across it to mark a loop, which turns it on,
 * snapping to barlines (beats with Shift). Drag the loop's middle to move it or an edge to resize it, whether it's
 * on or off. A click does nothing: the Loop button, the L key, and the right-click menu turn the loop on and off.
 */
export function mountLoopBand(options: LoopBandOptions): LoopBand {
  const { passage, band, region, shade, signal } = options;
  const { timing } = passage;

  function place(element: HTMLElement, [start, end]: readonly [number, number]): void {
    element.style.left = `${100 * timing.secondsAtTick(start) / passage.duration}%`;
    element.style.right = `${100 * (1 - timing.secondsAtTick(end) / passage.duration)}%`;
  }

  /** Shows the loop, or a drag's `preview` of it, which is on unless it adjusts a loop that's off. */
  function show(loop: LoopRange | undefined, preview?: readonly [number, number], previewOn = true): void {
    const range = preview ?? (loop && [loop.startTick, loop.endTick] as const);
    const on = preview ? previewOn : Boolean(loop?.enabled);
    region.hidden = !range;
    shade.hidden = !on;
    if (!range) {
      band.title = "Drag to set a loop";
      return;
    }
    place(region, range);
    place(shade, range);
    region.dataset.state = on ? "on" : "off";
    const where = describeLoop(passage, range[0], range[1]);
    band.title = `Loop ${on ? "on" : "off"}: ${where}\nDrag to draw a new loop · right-click for options`;
    region.title = `${where}\nDrag to move · drag an edge to resize · right-click for options`;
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
      show(loop, range, !(edge || onRegion) || Boolean(loop?.enabled));
    };
    const finish = (keep: boolean): void => {
      drag.abort();
      band.classList.remove("dragging");
      if (keep && moved && range) options.set(range, Boolean(edge || onRegion));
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
    options.openMenu(event.clientX, event.clientY, secondsAt(event.clientX));
  }, { signal });

  band.removeAttribute("aria-disabled");
  return { show: loop => show(loop) };
}
