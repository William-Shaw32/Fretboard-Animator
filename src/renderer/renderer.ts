import { canClickEveryOtherBeat, metronomeClicks, PassagePlayer, type MetronomeClick, type MetronomeSettings } from "./audio.js";
import { openContextMenu, type MenuItem } from "./context-menu.js";
import { EditHistory, type HistoryStep } from "./edit-history.js";
import { FretboardView, type FretboardMode, type FretboardNote } from "./fretboard.js";
import { animationKey } from "./library-tree.js";
import { mountLibrary, type TempoEdit } from "./library-view.js";
import { mountLoopBand } from "./loop-band.js";
import { describeLoop, gridUnitAt, loadLoop, saveLoop, sectionsRange, type LoopRange } from "./loop-range.js";
import {
  loadMetronomeSettings, maxAccentEvery, readClickAccent, readClickSpacing, saveMetronomeSettings,
} from "./metronome-settings.js";
import { createNoteSpeller, intervalName, spellTuning } from "./note-spelling.js";
import { stepNote, stepSpan } from "./note-step.js";
import { keyMarkerAt, noteAt, readPassageJson, type Passage, type TimedNote } from "./score.js";
import { mountSectionStrip, type SectionStrip } from "./section-strip.js";
import { formatBpm, mountTempoField } from "./tempo-field.js";
import { describeTick, meterLabel, mountTimeline, type Timeline } from "./timeline.js";
import {
  clampSpeed, defaultSpeed, loadSpeed, maxSpeed, minSpeed, saveSpeed, speedAtFraction, speedFraction, speedMarks, speedStep,
} from "./speed.js";
import {
  defaultMetronomeVolume, defaultVolume, describeVolume, loadMetronomeVolume, loadVolume, saveMetronomeVolume, saveVolume,
  volumeBigStep, volumeGain, volumeStep,
} from "./volume.js";
import {
  describeShift, loadTuningShift, saveTuningShift, shiftLimits, shiftPassage, tuningNames,
} from "./tuning-shift.js";

function required<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing interface control: ${id}`);
  return element as T;
}

// The section, then the recording range. The range keeps its leading dot, so a wrap moves both to the next line.
function showRange(section?: string, range?: string): void {
  const element = document.getElementById("piece-range");
  if (!element) return;
  element.replaceChildren();
  if (section) element.append(section);
  if (range) {
    const time = document.createElement("span");
    time.className = "piece-range-time";
    time.textContent = section ? `· ${range}` : range;
    element.append(...(section ? [" ", time] : [time]));
  }
}

/** Whether keys typed here go into a text field, which keeps Space and letter shortcuts for itself. */
function typingIn(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("input:not([type=range]), textarea, [contenteditable]") !== null;
}

// Space only ever plays and pauses. Outside text fields it doesn't press the focused button, open a menu, or
// scroll, so after clicking the Loop or Metronome button, Space still means Play.
for (const type of ["keydown", "keypress", "keyup"] as const) {
  document.addEventListener(type, event => {
    if (event.code === "Space" && !typingIn(event.target)) event.preventDefault();
  }, { capture: true });
}

function updateText(id: string, value: string): void {
  const element = document.getElementById(id);
  if (element) element.textContent = value;
}

// Frets on the player's own instrument. The full view always shows this many, whatever the animation's
// fretCount, which only bounds the frets a score may use. A future setting can let the player change it.
const playerFretCount = 20;

// These settings outlive each mounted animation, so they stay as the player left them when another one opens.
let metronomeOn = false;
// The whole neck until the player picks "Fit to animation".
let viewMode: FretboardMode = "full";
// What the note badges show: the notes' names, their intervals above the key's tonic, or nothing. Names at each
// launch.
type LabelMode = "notes" | "intervals" | "blank";
const labelNames: Record<LabelMode, string> = { notes: "note names", intervals: "degrees", blank: "blank" };
let labelMode: LabelMode = "notes";
// Undo for the open animation's edits. It survives the reload after a tempo change, and starts empty for each
// animation opened from the library.
let history = new EditHistory();

// Standard four-string bass, shown on the empty neck before an animation is opened.
const emptyTuning = [
  { name: "G", midi: 43 },
  { name: "D", midi: 38 },
  { name: "A", midi: 33 },
  { name: "E", midi: 28 },
];

/** "Bass Fretboard": the heading names the instrument shown. */
function showInstrument(instrument: string): void {
  const name = instrument.trim();
  updateText("board-title", `${name.charAt(0).toUpperCase()}${name.slice(1)} Fretboard`);
}

function showTuning(tuning: readonly { name: string; midi: number }[], recorded?: string): void {
  const readout = required("tuning-readout");
  readout.textContent = [...spellTuning(tuning)].reverse().map(string => string.name).join(" · ");
  readout.title = recorded ? `${readout.textContent} (recorded in ${recorded})` : readout.textContent;
}

function showMetronome(button: HTMLElement): void {
  button.setAttribute("aria-pressed", String(metronomeOn));
}

const metronomeOptionsButton = required<HTMLButtonElement>("metronome-options-button");
const metronomeOptions = required("metronome-options");
const clicksSelect = required<HTMLSelectElement>("metronome-clicks");
const accentSelect = required<HTMLSelectElement>("metronome-accent");

for (let every = 2; every <= maxAccentEvery; every++) accentSelect.add(new Option(`Every ${every} clicks`, String(every)));

const metronomeVolume = required<HTMLInputElement>("metronome-volume");
// The open animation's player, which both volume controls set. Their levels outlast it, for the session.
let volumeTarget: PassagePlayer | undefined;

/** Opens or closes the metronome options panel, which opens above the Metronome button. */
function showMetronomeOptions(open: boolean, returnFocus = false): void {
  if (open && metronomeOptionsButton.disabled) return;
  metronomeOptions.hidden = !open;
  metronomeOptionsButton.setAttribute("aria-expanded", String(open));
  if (open) metronomeVolume.focus();
  else if (returnFocus) metronomeOptionsButton.focus();
}

/** Shows the metronome's volume on its slider. Like the instrument volume, it lasts the session, not one animation. */
function showMetronomeVolume(): void {
  const level = loadMetronomeVolume();
  const text = describeVolume(level);
  metronomeVolume.value = String(level);
  metronomeVolume.style.setProperty("--level", String(level / 100));
  metronomeVolume.setAttribute("aria-valuetext", text);
  required("metronome-volume-value").textContent = text;
}

function setMetronomeVolume(value: number): void {
  saveMetronomeVolume(value);
  showMetronomeVolume();
  volumeTarget?.setClickVolume(volumeGain(loadMetronomeVolume()));
}

metronomeVolume.addEventListener("input", () => setMetronomeVolume(Number(metronomeVolume.value)));
metronomeVolume.addEventListener("dblclick", () => setMetronomeVolume(defaultMetronomeVolume));
metronomeVolume.addEventListener("wheel", event => {
  if (event.deltaY === 0) return;
  event.preventDefault();
  setMetronomeVolume(loadMetronomeVolume() + (event.deltaY < 0 ? volumeStep : -volumeStep));
}, { passive: false });
showMetronomeVolume();

metronomeOptionsButton.addEventListener("click", () => showMetronomeOptions(metronomeOptions.hasAttribute("hidden")));
required("metronome-button").addEventListener("contextmenu", event => {
  event.preventDefault();
  showMetronomeOptions(true);
});
document.addEventListener("pointerdown", event => {
  if (!metronomeOptions.hasAttribute("hidden") && !(event.target instanceof Node && event.target.parentElement?.closest(".metronome-group"))) {
    showMetronomeOptions(false);
  }
});
metronomeOptions.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  event.preventDefault();
  event.stopPropagation();
  showMetronomeOptions(false, true);
});

const boardMount = required("board-mount");
const tuningButton = required<HTMLButtonElement>("tuning-button");
const tuningOptions = required("tuning-options");
const tuningDown = required<HTMLButtonElement>("tuning-down");
const tuningUp = required<HTMLButtonElement>("tuning-up");
const tuningReset = required<HTMLButtonElement>("tuning-reset");

/** The open animation's tuning, as the tuning control needs it. */
interface TuningControl {
  /** Semitones every string is moved from the recorded tuning. */
  shift: number;
  limits: [low: number, high: number];
  /** String names from the lowest string, as recorded and as now tuned. */
  recorded: string;
  current: string;
  signal: AbortSignal;
  retune(semitones: number): void;
}
let tuning: TuningControl | undefined;

/** Fills in the tuning panel and the string names' label. */
function showTuningShift(): void {
  if (!tuning) return;
  const { shift, limits: [low, high], recorded, current } = tuning;
  required("tuning-shift").textContent = describeShift(shift);
  required("tuning-strings").textContent = current;
  tuningDown.disabled = shift <= low;
  tuningUp.disabled = shift >= high;
  tuningReset.disabled = shift === 0;
  tuningButton.setAttribute("aria-label", `Tuning: ${current}${shift === 0 ? "" : `, ${describeShift(shift)} from the recording`}`);
  tuningButton.title = shift === 0 ? "Change the tuning" : `${describeShift(shift)} from the recorded ${recorded}. Click to change.`;
}

/** Opens the tuning panel beside the string names, kept inside the fretboard. */
function showTuningOptions(open: boolean, returnFocus = false): void {
  if (open && (!tuning || tuningButton.hidden)) return;
  tuningOptions.hidden = !open;
  tuningButton.setAttribute("aria-expanded", String(open));
  if (open) {
    showTuningShift();
    tuningOptions.style.left = `${tuningButton.offsetLeft + tuningButton.offsetWidth + 10}px`;
    const room = boardMount.clientHeight - tuningOptions.offsetHeight - 8;
    tuningOptions.style.top = `${Math.max(8, Math.min(tuningButton.offsetTop, room))}px`;
    (tuningUp.disabled ? tuningDown : tuningUp).focus();
  } else if (returnFocus) tuningButton.focus();
}

function stepTuning(semitones: number): void {
  if (tuning) tuning.retune(tuning.shift + semitones);
}

tuningButton.addEventListener("click", () => showTuningOptions(tuningOptions.hasAttribute("hidden")));
tuningButton.addEventListener("keydown", event => {
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
  event.preventDefault();
  stepTuning(event.key === "ArrowUp" ? 1 : -1);
});
tuningButton.addEventListener("contextmenu", event => {
  event.preventDefault();
  if (!tuning) return;
  showTuningOptions(false);
  const { shift, recorded } = tuning;
  openContextMenu({
    label: "Tuning options",
    items: [{
      text: "Reset to recorded tuning",
      hint: recorded,
      enabled: shift !== 0,
      run: () => tuning?.retune(0),
    }],
    x: event.clientX,
    y: event.clientY,
    signal: tuning.signal,
    returnFocus: tuningButton,
  });
});
tuningDown.addEventListener("click", () => stepTuning(-1));
tuningUp.addEventListener("click", () => stepTuning(1));
tuningReset.addEventListener("click", () => {
  tuning?.retune(0);
  tuningDown.focus();
});
document.addEventListener("pointerdown", event => {
  if (tuningOptions.hasAttribute("hidden") || !(event.target instanceof Node)) return;
  if (!tuningOptions.contains(event.target) && !tuningButton.contains(event.target)) showTuningOptions(false);
});
tuningOptions.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  event.preventDefault();
  event.stopPropagation();
  showTuningOptions(false, true);
});

const volumeButton = required<HTMLButtonElement>("volume-button");
const volumePanel = required("volume-panel");
const volumeFader = required("volume-fader");
const volumeMenus = new AbortController();

/** Shows the volume level on the fader, its readout, and the button's icon. */
function showVolume(): void {
  const level = loadVolume();
  const text = describeVolume(level);
  volumeFader.style.setProperty("--level", String(level / 100));
  volumeFader.setAttribute("aria-valuenow", String(level));
  volumeFader.setAttribute("aria-valuetext", text);
  required("volume-value").textContent = text;
  volumeButton.dataset.level = level === 0 ? "muted" : level < 50 ? "low" : "high";
  volumeButton.setAttribute("aria-label", `Instrument volume: ${text}`);
  volumeButton.title = level === defaultVolume ? "Instrument volume" : `Instrument volume: ${text}. Right-click to reset.`;
}

function setVolume(value: number): void {
  saveVolume(value);
  showVolume();
  volumeTarget?.setVolume(volumeGain(loadVolume()));
}

function showVolumePanel(open: boolean, returnFocus = false): void {
  volumePanel.hidden = !open;
  volumeButton.setAttribute("aria-expanded", String(open));
  if (open) volumeFader.focus();
  else if (returnFocus) volumeButton.focus();
}

/** The fader level under a point, from the bottom of its travel (0) to the top (100). */
function volumeAt(clientY: number): number {
  const box = volumeFader.getBoundingClientRect();
  const inset = 8;
  return ((box.bottom - inset - clientY) / (box.height - 2 * inset)) * 100;
}

/** Arrow keys step the level, Page Up and Page Down step it further, and Home and End go to the ends. */
function volumeKey(event: KeyboardEvent, ends: boolean): boolean {
  const level = loadVolume();
  const steps: Record<string, number> = {
    ArrowUp: volumeStep, ArrowRight: volumeStep, ArrowDown: -volumeStep, ArrowLeft: -volumeStep,
    PageUp: volumeBigStep, PageDown: -volumeBigStep,
  };
  if (event.key in steps) setVolume(level + steps[event.key]);
  else if (ends && event.key === "Home") setVolume(0);
  else if (ends && event.key === "End") setVolume(100);
  else return false;
  event.preventDefault();
  return true;
}

function wheelVolume(event: WheelEvent): void {
  if (event.deltaY === 0) return;
  event.preventDefault();
  setVolume(loadVolume() + (event.deltaY < 0 ? volumeStep : -volumeStep));
}

volumeButton.addEventListener("click", () => showVolumePanel(volumePanel.hasAttribute("hidden")));
volumeButton.addEventListener("keydown", event => {
  if (event.key === "ArrowUp" || event.key === "ArrowDown") volumeKey(event, false);
});
volumeButton.addEventListener("wheel", wheelVolume, { passive: false });
volumeButton.addEventListener("contextmenu", event => {
  event.preventDefault();
  showVolumePanel(false);
  openContextMenu({
    label: "Volume options",
    items: [{
      text: "Reset volume",
      hint: describeVolume(defaultVolume),
      enabled: loadVolume() !== defaultVolume,
      run: () => setVolume(defaultVolume),
    }],
    x: event.clientX,
    y: event.clientY,
    signal: volumeMenus.signal,
    returnFocus: volumeButton,
  });
});
volumeFader.addEventListener("pointerdown", event => {
  if (event.button !== 0) return;
  event.preventDefault();
  volumeFader.focus();
  volumeFader.setPointerCapture(event.pointerId);
  setVolume(volumeAt(event.clientY));
});
volumeFader.addEventListener("pointermove", event => {
  if (volumeFader.hasPointerCapture(event.pointerId)) setVolume(volumeAt(event.clientY));
});
volumeFader.addEventListener("dblclick", () => setVolume(defaultVolume));
volumeFader.addEventListener("keydown", event => { volumeKey(event, true); });
volumePanel.addEventListener("wheel", wheelVolume, { passive: false });
volumePanel.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  event.preventDefault();
  event.stopPropagation();
  showVolumePanel(false, true);
});
document.addEventListener("pointerdown", event => {
  if (volumePanel.hasAttribute("hidden") || !(event.target instanceof Node)) return;
  if (!volumePanel.contains(event.target) && !volumeButton.contains(event.target)) showVolumePanel(false);
});
showVolume();

// The fretboard's own settings, in the header: the labels menu, then the view menu. Like the view, the labels are
// a way of reading the fretboard, not part of a song, so they stay as the player left them across animations.
const labelsButton = required<HTMLButtonElement>("labels-button");
const viewButton = required<HTMLButtonElement>("view-button");
/** How the open animation (or the empty neck) applies the fretboard settings. */
let boardControl: {
  setView(mode: FretboardMode): void;
  setLabels(mode: LabelMode): void;
  /** Whether "Fit to animation" applies, which it doesn't with no animation open. */
  canFit: boolean;
  /** Whether the animation names a tonal center anywhere, which intervals are counted from. */
  hasKey: boolean;
  signal: AbortSignal;
} | undefined;
let closeBoardMenu: (() => void) | undefined;
let boardMenuFor: HTMLButtonElement | undefined;

function showBoardMenus(): void {
  const labels = shownLabels();
  labelsButton.dataset.current = labels;
  labelsButton.disabled = !boardControl;
  labelsButton.title = "Note labels";
  labelsButton.setAttribute("aria-label", `Note labels: ${labelNames[labels]}`);
  viewButton.dataset.current = viewMode;
  viewButton.disabled = !boardControl;
  viewButton.title = "Fretboard view";
  viewButton.setAttribute("aria-label", `Fretboard view: ${viewMode === "fit" ? "fit to animation" : "full fretboard"}`);
}

/**
 * The labels the badges show. Degrees are counted from the key, so an animation with no researched tonal center
 * shows names in their place, and the player's choice comes back with the next animation that has one.
 */
function shownLabels(): LabelMode {
  return labelMode === "intervals" && !(boardControl?.hasKey ?? true) ? "notes" : labelMode;
}

/** Drops a menu of choices down from a header button, or closes it if it's already open. */
function openBoardMenu(button: HTMLButtonElement, label: string, items: MenuItem[], alignRight: boolean): void {
  // Pressing a menu's own button again closes it. Pressing the other one switches menus.
  const wasOpen = boardMenuFor === button;
  closeBoardMenu?.();
  if (wasOpen) return;
  if (!boardControl) return;
  const box = button.getBoundingClientRect();
  closeBoardMenu = openContextMenu({
    label, items, x: alignRight ? box.right : box.left, y: box.bottom + 4, alignRight, signal: boardControl.signal,
    returnFocus: button, anchor: button, onClose: () => {
      closeBoardMenu = undefined;
      boardMenuFor = undefined;
    },
  });
  boardMenuFor = button;
}

labelsButton.addEventListener("click", () => {
  const hasKey = boardControl?.hasKey ?? true;
  const labels = shownLabels();
  openBoardMenu(labelsButton, "Note labels", [
    { text: "Notes", hint: "C E♭ G", checked: labels === "notes", enabled: true, run: () => boardControl?.setLabels("notes") },
    {
      text: "Degrees", hint: hasKey ? "R m3 P5" : "No key", checked: labels === "intervals", enabled: hasKey,
      run: () => boardControl?.setLabels("intervals"),
    },
    { text: "Blank", checked: labels === "blank", enabled: true, run: () => boardControl?.setLabels("blank") },
  ], false);
});
viewButton.addEventListener("click", () => openBoardMenu(viewButton, "Fretboard view", [
  { text: "Fit to animation", checked: viewMode === "fit", enabled: boardControl?.canFit ?? false, run: () => boardControl?.setView("fit") },
  { text: "Full fretboard", checked: viewMode === "full", enabled: true, run: () => boardControl?.setView("full") },
], true));

const speedButton = required<HTMLButtonElement>("speed-button");
const speedPanel = required("speed-panel");
const speedSlider = required("speed-slider");
const speedReset = required<HTMLButtonElement>("speed-reset");
const speedMenus = new AbortController();
/** The open animation's speed and how to change it. The speed belongs to an animation, so it waits until one is open. */
let speedControl: { speed: number; set(speed: number): void } | undefined;

// Dots along the slider at 25, 50, 75, 100, 125, and 150%, set here because the page's security policy allows no
// inline styles in the HTML.
speedSlider.querySelector(".speed-thumb")?.before(...speedMarks.map(mark => {
  const dot = document.createElement("span");
  dot.className = mark === defaultSpeed ? "speed-mark speed-mark-full" : "speed-mark";
  dot.style.setProperty("--fraction", String(speedFraction(mark)));
  return dot;
}));

/** Shows a speed on the readout and the slider. While dragging, `pending` shows where the thumb is, not yet applied. */
function showSpeed(pending?: number): void {
  const speed = speedControl?.speed ?? defaultSpeed;
  const shown = pending ?? speed;
  const text = `${shown}%`;
  required("speed-percent").textContent = `${speed}%`;
  speedButton.style.setProperty("--fraction", speedFraction(speed).toFixed(4));
  speedButton.setAttribute("aria-label", `Practice speed: ${speed}%`);
  speedButton.title = speed === defaultSpeed ? "Practice speed" : `Practice speed: ${speed}% of the tempo. Right-click to reset.`;
  speedSlider.style.setProperty("--fraction", speedFraction(shown).toFixed(4));
  speedSlider.setAttribute("aria-valuenow", String(shown));
  speedSlider.setAttribute("aria-valuetext", text);
  required("speed-value").textContent = text;
  speedReset.disabled = shown === defaultSpeed;
}

/** Applies a speed: the audio is rendered again at it, so it takes effect when a drag ends, not during it. */
function setSpeed(value: number): void {
  if (!speedControl) return;
  const speed = clampSpeed(value);
  if (speed !== speedControl.speed) speedControl.set(speed);
  showSpeed();
}

function showSpeedPanel(open: boolean, returnFocus = false): void {
  if (open && speedButton.disabled) return;
  speedPanel.hidden = !open;
  speedButton.setAttribute("aria-expanded", String(open));
  if (open) {
    showSpeed();
    speedSlider.focus({ focusVisible: false } as FocusOptions);
  } else if (returnFocus) speedButton.focus();
}

/** The speed under a point along the slider, snapped to a 5% step. */
function speedAt(clientX: number): number {
  const box = speedSlider.getBoundingClientRect();
  const radius = box.height / 2;
  return speedAtFraction((clientX - box.left - radius) / (box.width - 2 * radius));
}

speedButton.addEventListener("click", () => showSpeedPanel(speedPanel.hasAttribute("hidden")));
speedButton.addEventListener("contextmenu", event => {
  event.preventDefault();
  if (!speedControl) return;
  showSpeedPanel(false);
  openContextMenu({
    label: "Speed options",
    items: [{ text: "Reset speed", hint: `${defaultSpeed}%`, enabled: speedControl.speed !== defaultSpeed, run: () => setSpeed(defaultSpeed) }],
    x: event.clientX,
    y: event.clientY,
    signal: speedMenus.signal,
    returnFocus: speedButton,
  });
});
speedSlider.addEventListener("pointerdown", event => {
  if (event.button !== 0 || !speedControl) return;
  event.preventDefault();
  speedSlider.focus({ focusVisible: false } as FocusOptions);
  speedSlider.setPointerCapture(event.pointerId);
  let pending = speedAt(event.clientX);
  showSpeed(pending);
  const drag = new AbortController();
  speedSlider.addEventListener("pointermove", moveEvent => {
    pending = speedAt(moveEvent.clientX);
    showSpeed(pending);
  }, { signal: drag.signal });
  speedSlider.addEventListener("pointerup", () => {
    drag.abort();
    setSpeed(pending);
  }, { signal: drag.signal });
  speedSlider.addEventListener("pointercancel", () => {
    drag.abort();
    showSpeed();
  }, { signal: drag.signal });
});
speedSlider.addEventListener("dblclick", () => setSpeed(defaultSpeed));
speedSlider.addEventListener("keydown", event => {
  if (!speedControl) return;
  const steps: Record<string, number> = {
    ArrowRight: speedStep, ArrowUp: speedStep, ArrowLeft: -speedStep, ArrowDown: -speedStep, PageUp: 25, PageDown: -25,
  };
  if (event.key in steps) setSpeed(speedControl.speed + steps[event.key]);
  else if (event.key === "Home") setSpeed(minSpeed);
  else if (event.key === "End") setSpeed(maxSpeed);
  else return;
  event.preventDefault();
});
// The wheel moves the thumb at once and applies the speed once it stops, so scrolling past a few steps renders once.
let wheelSpeed: number | undefined;
let wheelTimer: ReturnType<typeof setTimeout> | undefined;
speedPanel.addEventListener("wheel", event => {
  if (event.deltaY === 0 || !speedControl) return;
  event.preventDefault();
  wheelSpeed = clampSpeed((wheelSpeed ?? speedControl.speed) + (event.deltaY < 0 ? speedStep : -speedStep));
  showSpeed(wheelSpeed);
  clearTimeout(wheelTimer);
  wheelTimer = setTimeout(() => {
    const speed = wheelSpeed;
    wheelSpeed = undefined;
    if (speed !== undefined) setSpeed(speed);
  }, 350);
}, { passive: false });
speedReset.addEventListener("click", () => {
  setSpeed(defaultSpeed);
  speedSlider.focus();
});
speedPanel.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  event.preventDefault();
  event.stopPropagation();
  showSpeedPanel(false, true);
});
document.addEventListener("pointerdown", event => {
  if (speedPanel.hasAttribute("hidden") || !(event.target instanceof Node)) return;
  if (!speedPanel.contains(event.target) && !speedButton.contains(event.target)) showSpeedPanel(false);
});

/**
 * The state before any animation is opened: an empty full neck in standard bass tuning. Fields with nothing to
 * show are blank but keep their space, so opening an animation fills them in without moving anything. The
 * metronome can be set ahead of time.
 */
function mountEmpty(): () => void {
  const canvas = required<HTMLCanvasElement>("fretboard");
  const player = required("player");
  const metronomeButton = required<HTMLButtonElement>("metronome-button");
  const tempoInput = required<HTMLInputElement>("tempo-field");
  const status = required("transport-status");
  const listeners = new AbortController();
  // The speed belongs to an animation too.
  speedControl = undefined;
  showSpeedPanel(false);
  speedButton.disabled = true;
  showSpeed();
  // A loop belongs to an animation, so it waits until one is open.
  const loopButton = required<HTMLButtonElement>("loop-button");
  loopButton.disabled = true;
  loopButton.setAttribute("aria-pressed", "false");
  loopButton.title = "Loop (L)";
  required("loop-band").setAttribute("aria-disabled", "true");
  required("loop-band").removeAttribute("title");
  required("loop-region").hidden = true;
  required("loop-shade").hidden = true;
  tempoInput.value = "";
  tempoInput.disabled = true;
  const view = new FretboardView(canvas, { strings: emptyTuning, fretCount: playerFretCount, usedFrets: [], playerFrets: playerFretCount });
  view.setMode("full");
  player.dataset.empty = "";
  for (const id of ["piece-title", "piece-credit", "piece-detail", "piece-range"]) updateText(id, "");
  showInstrument("Bass");
  showTuning(emptyTuning);
  canvas.setAttribute("aria-label", "4-string bass fretboard, standard tuning");
  // The tuning belongs to an animation, so it can only be changed once one is open.
  tuning = undefined;
  showTuningOptions(false);
  tuningButton.hidden = true;
  // The empty neck is always the full one. The labels can be chosen ahead of time.
  boardControl = {
    setView: () => {},
    setLabels: mode => {
      labelMode = mode;
      showBoardMenus();
    },
    canFit: false,
    hasKey: true,
    signal: listeners.signal,
  };
  showBoardMenus();
  metronomeButton.disabled = false;
  metronomeButton.style.setProperty("--beat", String(metronomeOn ? 1 : 0));
  showMetronome(metronomeButton);
  // The metronome's volume can be set ahead of time, but click spacing and accents belong to each animation,
  // so they wait until one is open.
  showMetronomeOptions(false);
  clicksSelect.disabled = true;
  accentSelect.disabled = true;
  const toggle = (): void => {
    metronomeOn = !metronomeOn;
    showMetronome(metronomeButton);
    metronomeButton.style.setProperty("--beat", String(metronomeOn ? 1 : 0));
    status.textContent = metronomeOn ? "Metronome on." : "Metronome off.";
  };
  metronomeButton.addEventListener("click", toggle, { signal: listeners.signal });
  document.addEventListener("keydown", event => {
    if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target instanceof HTMLElement ? event.target : undefined;
    if (event.key.toLowerCase() !== "m" || target?.closest("input:not([type=range]), textarea, select, [contenteditable]")) return;
    event.preventDefault();
    toggle();
  }, { signal: listeners.signal });
  return () => {
    listeners.abort();
    view.dispose();
    delete player.dataset.empty;
  };
}

function formatTime(seconds: number): string {
  const total = Math.floor(seconds + 0.001);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

// Animations longer than this show their audio loading on the Play button. Shorter ones render too fast to see.
const progressAfterSeconds = 60;
// How long the loading ring takes to sweep to full once the audio is ready. Matches its transition in the CSS.
const loadingFinishMs = 160;
// How long a note's attack flash lasts on the fretboard.
const attackSeconds = 0.105;

const tempoBeatNames: Readonly<Record<string, string>> = {
  "1/1": "whole note",
  "1/2": "half note",
  "1/4": "quarter note",
  "1/8": "eighth note",
  "1/16": "sixteenth note",
  "3/4": "dotted half",
  "3/8": "dotted quarter",
  "3/16": "dotted eighth",
};

/** Where to pick up after a tempo change reloads the animation, and what to announce. */
interface Resume {
  tick: number;
  play: boolean;
  message: string;
}

function mount(recorded: Passage, id: string, resume?: Resume): () => void {
  let animationId = id;
  // The player can retune every string by the same amount, keeping the researched fingering. The rest of the
  // player works from the retuned passage, so the note names, the sound, and the key follow the tuning.
  const identity = animationKey({ ...recorded, id: "" });
  const limits = shiftLimits(recorded);
  const shift = Math.max(limits[0], Math.min(limits[1], loadTuningShift(identity)));
  const passage = shiftPassage(recorded, shift);
  const spellNote = createNoteSpeller(passage);
  const canvas = required<HTMLCanvasElement>("fretboard");
  const playButton = required<HTMLButtonElement>("play-button");
  const startButton = required<HTMLButtonElement>("start-button");
  const ruler = required("ruler");
  const playhead = required("playhead");
  const sectionMarkers = required("section-markers");
  const playLabel = required("play-label");
  const elapsed = required("elapsed");
  const barReadout = required("bar-readout");
  const pieceDetail = required("piece-detail");
  const meterReadout = required("meter-readout");
  const keyReadout = required("key-readout");
  const status = required("transport-status");
  const metronomeButton = required<HTMLButtonElement>("metronome-button");
  const tempoInput = required<HTMLInputElement>("tempo-field");
  const loopButton = required<HTMLButtonElement>("loop-button");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const listeners = new AbortController();
  const { signal } = listeners;
  const usedFrets = passage.notes.map(note => note.fret);
  const view = new FretboardView(canvas, {
    // Named as players name tunings, all sharps or all flats, rather than in the score's fixed spelling.
    strings: spellTuning(passage.tuning),
    // A passage that goes past the player's neck gets a longer neck for the whole animation,
    // with the extra frets faded, so the player sees from the start that their instrument is short.
    fretCount: Math.max(playerFretCount, ...usedFrets),
    usedFrets,
    playerFrets: playerFretCount,
    onLabelArea: ({ left, top, width, height }) => {
      Object.assign(tuningButton.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
    },
  });

  updateText("piece-title", passage.title);
  updateText("piece-credit", passage.artist);
  const instrument = passage.performer ? `${passage.performer} on ${passage.instrument.toLowerCase()}` : passage.instrument;
  showRange(passage.section, passage.recordingRange);
  showInstrument(passage.instrument);
  const recordedNames = tuningNames(recorded.tuning);
  const currentNames = tuningNames(passage.tuning);
  showTuning(passage.tuning, shift === 0 ? undefined : recordedNames);
  updateText("duration", formatTime(passage.duration));
  canvas.setAttribute("aria-label", `${passage.tuning.length}-string ${passage.instrument.toLowerCase()} fretboard`);
  status.classList.add("sr-only");
  status.textContent = "Ready";

  const player = new PassagePlayer(passage, () => {
    updateTransport();
    refresh();
    status.textContent = "Playback finished.";
  });
  player.setMetronome(metronomeOn);
  player.setVolume(volumeGain(loadVolume()));
  player.setClickVolume(volumeGain(loadMetronomeVolume()));
  volumeTarget = player;
  // The practice speed, as last set for this animation this session.
  player.setSpeed(loadSpeed(identity) / 100);
  const { timing } = passage;

  // How the metronome clicks for this animation, as the player last set it.
  const metronomeKey = identity;
  let clickSettings = loadMetronomeSettings(metronomeKey);
  // The loud clicks, which the light pulses with. Soft clicks between beats don't flash it.
  let pulses: MetronomeClick[] = [];
  function applyClickSettings(settings: MetronomeSettings): void {
    clickSettings = settings;
    player.setClickSettings(settings);
    pulses = metronomeClicks(passage, settings).filter(click => !click.soft);
    clicksSelect.value = settings.clicks;
    accentSelect.value = String(settings.accent);
  }
  applyClickSettings(clickSettings);
  clicksSelect.querySelector<HTMLOptionElement>('option[value="double"]')!.disabled = !canClickEveryOtherBeat(passage);
  clicksSelect.disabled = false;
  accentSelect.disabled = false;
  const changeClicks = (settings: MetronomeSettings, message: string): void => {
    applyClickSettings(settings);
    saveMetronomeSettings(metronomeKey, settings);
    status.textContent = message;
    refresh();
  };
  clicksSelect.addEventListener("change", () => {
    const clicks = readClickSpacing(clicksSelect.value);
    changeClicks({ ...clickSettings, clicks }, `Metronome clicks ${clicksSelect.selectedOptions[0].text.toLowerCase()}.`);
  }, { signal });
  accentSelect.addEventListener("change", () => {
    const accent = readClickAccent(accentSelect.value);
    changeClicks({ ...clickSettings, accent }, `Metronome accent: ${accentSelect.selectedOptions[0].text.toLowerCase()}.`);
  }, { signal });

  /** The last loud click at or before a position, by binary search. */
  function pulseAt(position: number): number {
    let low = 0;
    let high = pulses.length - 1;
    let found = -1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (pulses[middle].time <= position) {
        found = middle;
        low = middle + 1;
      } else high = middle - 1;
    }
    return found;
  }

  let frameId = 0;
  let starting = false;
  // When the last note step sounded, in page time, and where its note starts, for its attack flash.
  let stepAt = -Infinity;
  let stepStart = -1;
  let shownNote: TimedNote | undefined;
  let fretboardNote: FretboardNote | undefined;
  let shownBar = "";
  let shownTime = "";
  let shownBeat = -1;
  let shownDownbeat = false;
  let strip: SectionStrip | undefined;
  let timeline: Timeline | undefined;

  function updateTransport(): void {
    playButton.disabled = starting;
    startButton.disabled = starting;
    playLabel.textContent = player.playing ? "Pause" : "Play";
    playButton.setAttribute("aria-label", player.playing ? "Pause" : "Play");
    playButton.querySelector("[data-play-icon]")?.toggleAttribute("hidden", player.playing);
    playButton.querySelector("[data-pause-icon]")?.toggleAttribute("hidden", !player.playing);
  }

  function render(): void {
    const position = player.position;
    timeline?.update(position);
    const time = formatTime(position);
    if (shownTime !== time) {
      shownTime = time;
      elapsed.textContent = time;
    }
    // Bar and beat, like a DAW's position display: 44.1 is bar 44, beat 1.
    const tick = timing.tickAtSeconds(position);
    const { bar, beat } = describeTick(passage, tick);
    const measure = timing.bars[bar - 1];
    const barText = `${String(bar).padStart(2, "0")}.${beat} / ${String(passage.bars.length).padStart(2, "0")}`;
    if (shownBar !== barText) {
      shownBar = barText;
      barReadout.textContent = barText;
    }
    const { bpm, beatUnit } = timing.bpmAtTick(tick);
    tempoField.show(bpm);
    // The tempo field shows the BPM. Name its beat when it isn't the usual quarter note.
    const namedTempoUnit = beatUnit && (beatUnit !== "1/4" || beatUnit !== measure.beatUnit);
    const tempoUnit = namedTempoUnit ? `tempo in ${tempoBeatNames[beatUnit] ?? `${beatUnit} note`}s` : "";
    // Older formats don't record the written time signature.
    const meter = meterLabel(measure) || "—";
    if (meterReadout.textContent !== meter) meterReadout.textContent = meter;
    const key = keyMarkerAt(passage, position);
    const keyText = key?.label ?? "—";
    if (keyReadout.textContent !== keyText) keyReadout.textContent = keyText;
    const detail = [instrument, tempoUnit].filter(Boolean).join(" · ");
    if (pieceDetail.textContent !== detail) pieceDetail.textContent = detail;
    strip?.update(position);
    const note = noteAt(passage, position);
    const pitch = note && noteLabel(note, key, true);
    let attack = 0;
    if (note && !reduceMotion.matches) {
      if (player.playing) attack = Math.max(0, 1 - (position - note.start) / attackSeconds);
      // A note stepped to flashes as it would on its attack in playback.
      else if (Math.abs(note.start - stepStart) < 1e-6) attack = Math.max(0, 1 - stepFlashAge() / attackSeconds);
    }
    if (shownNote !== note || fretboardNote?.pitch !== pitch) {
      fretboardNote = note && { string: note.string, fret: note.fret, pitch: pitch ?? note.pitch };
      shownNote = note;
    }
    view.setNote(fretboardNote, attack);
    // The light pulses on each click while playing, and stays lit while paused or with reduced motion.
    let beatLevel = metronomeOn ? 1 : 0;
    let downbeat = false;
    if (metronomeOn && player.playing && !reduceMotion.matches) {
      const index = pulseAt(position);
      if (index >= 0) {
        const { time: start, downbeat: accented } = pulses[index];
        const end = pulses[index + 1]?.time ?? passage.duration;
        beatLevel = Math.max(0, 1 - Math.max(0, position - start) / ((end - start) * 0.3));
        downbeat = accented;
      }
    }
    const level = Math.round(beatLevel * 40) / 40;
    if (shownBeat !== level) {
      shownBeat = level;
      metronomeButton.style.setProperty("--beat", String(level));
    }
    if (shownDownbeat !== downbeat) {
      shownDownbeat = downbeat;
      metronomeButton.toggleAttribute("data-downbeat", downbeat);
    }
  }

  function animate(): void {
    frameId = 0;
    refresh();
  }

  /** How long ago the last note step sounded, in seconds. */
  function stepFlashAge(): number {
    return (performance.now() - stepAt) / 1000;
  }

  function refresh(): void {
    render();
    const animating = player.playing || (!reduceMotion.matches && stepFlashAge() < attackSeconds);
    if (animating && !frameId) frameId = requestAnimationFrame(animate);
    if (!animating && frameId) {
      cancelAnimationFrame(frameId);
      frameId = 0;
    }
  }

  function seek(position: number): void {
    player.seek(position);
    updateTransport();
    refresh();
  }

  // Status messages are read out by screen readers. Problems are also shown on screen.
  function announce(message: string, visible = false): void {
    status.classList.toggle("sr-only", !visible);
    status.textContent = message;
  }

  function showLoading(fraction: number): void {
    playButton.toggleAttribute("data-loading", true);
    playButton.setAttribute("aria-busy", "true");
    playButton.style.setProperty("--progress", fraction.toFixed(3));
  }

  async function play(): Promise<void> {
    if (starting) return;
    starting = true;
    updateTransport();
    try {
      if (!await renderWithProgress()) return;
      await player.play();
      if (!signal.aborted && player.playing) {
        status.classList.add("sr-only");
        status.textContent = "Playing.";
      }
    } catch (error) {
      if (!signal.aborted) {
        status.classList.remove("sr-only");
        status.textContent = error instanceof RangeError ? error.message : "Audio playback could not start.";
        console.error(error);
      }
    } finally {
      starting = false;
      clearLoading();
      if (!signal.aborted) {
        updateTransport();
        refresh();
      }
    }
  }

  /**
   * Renders the audio if it hasn't been yet. A longer animation shows a ring on the Play button that fills as it
   * renders. Resolves to false if the animation closed meanwhile.
   */
  async function renderWithProgress(): Promise<boolean> {
    if (!player.needsRender || passage.duration <= progressAfterSeconds) return true;
    showLoading(0);
    await player.prepare(showLoading);
    if (signal.aborted) return false;
    showLoading(1);
    // Let the ring finish its sweep before the button changes.
    await new Promise(resolve => setTimeout(resolve, loadingFinishMs));
    return !signal.aborted;
  }

  function clearLoading(): void {
    playButton.removeAttribute("data-loading");
    playButton.removeAttribute("aria-busy");
    playButton.style.removeProperty("--progress");
  }

  /**
   * The arrow keys while paused: moves the playhead to the start of the next or previous note, skipping rests, and
   * sounds it. With the loop on and the playhead in it, stepping wraps around the loop, as playback does.
   */
  function stepThroughNotes(direction: 1 | -1): void {
    if (player.playing || starting) return;
    const range = loop?.enabled ? { start: timing.secondsAtTick(loop.startTick), end: timing.secondsAtTick(loop.endTick) } : undefined;
    const index = stepNote(passage.notes, player.position, direction, range);
    if (index === undefined) {
      announce(direction === 1 ? "Last note." : "First note.");
      return;
    }
    const span = stepSpan(passage.notes, index);
    seek(span.start);
    const note = noteAt(passage, span.start);
    if (note) {
      const { bar, beat } = describeTick(passage, timing.tickAtSeconds(span.start));
      announce(`${noteLabel(note, keyMarkerAt(passage, span.start))}, bar ${bar} beat ${beat}.`);
    }
    void soundStep(span.start, span.end);
  }

  async function soundStep(start: number, end: number): Promise<void> {
    try {
      // The first step on a long animation renders its audio, showing the ring, and holds further steps meanwhile.
      if (player.needsRender && passage.duration > progressAfterSeconds) {
        starting = true;
        updateTransport();
        try {
          if (!await renderWithProgress()) return;
        } finally {
          starting = false;
          clearLoading();
          if (!signal.aborted) updateTransport();
        }
      }
      if (!await player.auditionSpan(start, end) || signal.aborted) return;
      stepAt = performance.now();
      stepStart = start;
      refresh();
    } catch (error) {
      console.error("Could not sound the note.", error);
    }
  }

  function togglePlayback(): void {
    if (player.playing) {
      player.pause();
      status.textContent = "Paused.";
      updateTransport();
      refresh();
    } else {
      void play();
    }
  }

  // The loop the player set for this animation this session, kept in ticks so it stays on its bars and beats.
  let loop: LoopRange | undefined;

  /** Shows a loop, or none, and has the player repeat it while it's on. */
  function applyLoop(next: LoopRange | undefined, message?: string): void {
    loop = next;
    saveLoop(identity, next);
    player.setLoop(next?.enabled ? { start: timing.secondsAtTick(next.startTick), end: timing.secondsAtTick(next.endTick) } : undefined);
    loopBand.show(next);
    loopButton.setAttribute("aria-pressed", String(Boolean(next?.enabled)));
    const where = next && describeLoop(passage, next.startTick, next.endTick);
    loopButton.title = where ? `Loop (L): ${where}${next.enabled ? "" : ", off"}. Right-click for options.` : "Loop (L)";
    loopButton.setAttribute("aria-label", where ? `Loop, ${where}` : "Loop");
    if (message) announce(message);
    updateTransport();
    refresh();
  }

  /**
   * With the loop on and the playhead outside it, moves the playhead to the loop's start: always for `always`,
   * otherwise only when stopped, so Play plays the loop. Playing on outside it is left alone, as in a DAW.
   */
  function moveIntoLoop(always: boolean): void {
    if (!loop?.enabled) return;
    const start = timing.secondsAtTick(loop.startTick);
    const position = player.position;
    if (position >= start - 1e-9 && position < timing.secondsAtTick(loop.endTick)) return;
    if (always || !player.playing) seek(start);
  }

  /** Sets a loop and turns it on. */
  function setLoop([startTick, endTick]: readonly [number, number], label?: string, jump = false): void {
    const where = describeLoop(passage, startTick, endTick);
    applyLoop({ startTick, endTick, enabled: true }, `Looping ${label ? `${label}, ${where.toLowerCase()}` : where.toLowerCase()}.`);
    moveIntoLoop(jump);
  }

  /** The section under a position, or -1 before the first one. */
  function sectionAt(position: number): number {
    let index = -1;
    while (index + 1 < passage.sections.length && passage.sections[index + 1].startSeconds <= position + 1e-9) index++;
    return index;
  }

  /** Loops the section under the playhead, or its bar if it isn't in a section. */
  function loopCurrentSection(): void {
    const index = sectionAt(player.position);
    if (index >= 0) setLoop(sectionsRange(passage, index, index), passage.sections[index].label);
    else setLoop(gridUnitAt(passage, timing.tickAtSeconds(player.position)));
  }

  /** The Loop button and the L key: turns the loop on or off, or loops the current section when there's none. */
  function toggleLoop(): void {
    if (!loop) {
      loopCurrentSection();
      return;
    }
    const enabled = !loop.enabled;
    applyLoop({ ...loop, enabled }, enabled ? `Loop on, ${describeLoop(passage, loop.startTick, loop.endTick).toLowerCase()}.` : "Loop off.");
    moveIntoLoop(false);
  }

  /** Loops a section, or widens the loop to take it in, moving the playhead there like a click on it would. */
  function loopSection(index: number, extend: boolean): void {
    const range = sectionsRange(passage, index, index);
    if (extend && loop?.enabled) {
      setLoop([Math.min(range[0], loop.startTick), Math.max(range[1], loop.endTick)], undefined, true);
    } else setLoop(range, passage.sections[index].label, true);
  }

  /**
   * The loop menu. Opened from the loop band at `seconds`, it starts with Create loop, which loops the bar
   * right-clicked, in place of any loop there was.
   */
  function openLoopMenu(x: number, y: number, returnFocus?: HTMLElement, seconds?: number): void {
    const index = sectionAt(player.position);
    const create: MenuItem[] = seconds === undefined ? [] : [{
      text: "Create loop",
      enabled: true,
      run: () => setLoop(gridUnitAt(passage, timing.tickAtSeconds(seconds))),
    }];
    openContextMenu({
      label: "Loop options",
      items: [
        ...create,
        { text: loop?.enabled ? "Turn loop off" : "Turn loop on", hint: "L", enabled: Boolean(loop), run: toggleLoop },
        {
          text: "Loop the current section",
          hint: index >= 0 ? passage.sections[index].label : "",
          enabled: index >= 0,
          run: loopCurrentSection,
        },
        { text: "Clear loop", enabled: Boolean(loop), separated: true, run: () => applyLoop(undefined, "Loop cleared.") },
      ],
      x,
      y,
      signal,
      returnFocus,
    });
  }

  function toggleMetronome(): void {
    metronomeOn = !metronomeOn;
    player.setMetronome(metronomeOn);
    showMetronome(metronomeButton);
    status.textContent = metronomeOn ? "Metronome on." : "Metronome off.";
    refresh();
  }

  function setView(mode: FretboardMode): void {
    viewMode = mode;
    view.setMode(mode);
    canvas.dataset.view = mode;
    showBoardMenus();
  }

  // Degrees are counted from the tonic of the key at each note, so they need a researched tonal center.
  const hasKey = passage.keys.some(key => key.tonic !== null);

  /**
   * A note's label: its name, or in Degrees its interval above the tonic, where the key names one. Blank badges
   * still have a name for screen readers, so `forBadge` leaves it out only from the fretboard.
   */
  function noteLabel(note: TimedNote, key: ReturnType<typeof keyMarkerAt>, forBadge = false): string {
    if (forBadge && labelMode === "blank") return "";
    const name = spellNote(note, key) ?? note.pitch;
    return labelMode === "intervals" && key?.tonic ? intervalName(name, key.tonic) : name;
  }

  function setLabels(mode: LabelMode): void {
    labelMode = mode;
    showBoardMenus();
    announce({ notes: "Showing note names.", intervals: "Showing degrees from the root.", blank: "Note labels blank." }[mode]);
    refresh();
  }

  /**
   * Saves new BPMs for tempos in one step, then reloads the animation so the audio, ruler, and sections follow them,
   * picking up at the same bar and beat. Undo and redo save the earlier BPMs the same way.
   */
  async function setTempos(tempos: TempoEdit[], step: HistoryStep, message: string): Promise<void> {
    const previous = tempos.map(({ startTick }) => ({
      startTick,
      bpm: timing.tempos.find(tempo => tempo.startTick === startTick)?.bpm,
    }));
    const showCurrent = (): void => tempoField.show(timing.bpmAtTick(timing.tickAtSeconds(player.position)).bpm);
    if (!library || history.busy || previous.some(({ bpm }) => bpm === undefined)) {
      if (step !== "edit") history.failed({ kind: "tempo", tempos }, step);
      showCurrent();
      return;
    }
    history.busy = true;
    try {
      const saved = await library.setTempos(animationId, tempos);
      if (signal.aborted) return;
      history.saved({ kind: "tempo", tempos: previous as TempoEdit[] }, step);
      reopen(saved.json, saved.id, { tick: timing.tickAtSeconds(player.position), play: player.playing, message });
    } catch (error) {
      console.error("Could not save the tempo.", error);
      if (signal.aborted) return;
      history.failed({ kind: "tempo", tempos }, step);
      showCurrent();
      announce("Couldn't save the tempo. The library wasn't changed.", true);
    } finally {
      history.busy = false;
    }
  }

  /**
   * Retunes every string by the same number of semitones from the recording, then reloads the animation with the
   * new tuning, picking up at the same bar and beat. Nothing is saved: it's remembered for this session only.
   */
  function retune(semitones: number): void {
    const next = Math.max(limits[0], Math.min(limits[1], semitones));
    if (next === shift || signal.aborted) return;
    // A section or tempo save in flight would finish on the animation this replaces.
    if (history.busy) {
      announce("Still saving. Try again in a moment.");
      return;
    }
    saveTuningShift(identity, next);
    const names = tuningNames(shiftPassage(recorded, next).tuning);
    const message = next === 0 ? `Recorded tuning, ${names}.` : `Tuned ${describeShift(next)}: ${names}.`;
    show(shiftPassage(passage, -shift), animationId, { tick: timing.tickAtSeconds(player.position), play: player.playing, message });
  }
  tuning = { shift, limits, recorded: recordedNames, current: currentNames, signal, retune };
  tuningButton.hidden = false;
  showTuningShift();

  /** The tempo under the playhead. */
  const currentTempo = (): { startTick: number; bpm: number } => timing.bpmAtTick(timing.tickAtSeconds(player.position));

  // The tempos and sections as researched, for the reset options. Read once: edits in the player never change them.
  const researched = library?.researched(animationId).catch((error: unknown) => {
    console.error("Could not read the researched tempos and sections.", error);
    return undefined;
  });

  async function openTempoMenu(x: number, y: number): Promise<void> {
    const tempos = (await researched)?.tempos;
    if (signal.aborted || history.busy) return;
    const researchedAt = new Map(tempos?.map(({ startTick, bpm }) => [startTick, bpm]));
    const changed = timing.tempos
      .filter(({ startTick, bpm }) => researchedAt.has(startTick) && researchedAt.get(startTick) !== bpm)
      .map(({ startTick }) => ({ startTick, bpm: researchedAt.get(startTick)! }));
    const { startTick, bpm } = currentTempo();
    const original = researchedAt.get(startTick);
    const items: MenuItem[] = [{
      text: original === undefined ? "Reset to researched tempo" : `Reset to researched tempo (${formatBpm(original)} BPM)`,
      enabled: original !== undefined && original !== bpm,
      run: () => void setTempos([{ startTick, bpm: original! }], "edit", `Tempo reset to the researched ${formatBpm(original!)} BPM.`),
    }];
    // Resetting every tempo only means something when more than one has been changed.
    if (timing.tempos.length > 1 && changed.length > 1) {
      items.push({
        text: "Reset all tempos to researched",
        hint: `${changed.length} changed`,
        enabled: true,
        run: () => void setTempos(changed, "edit", `${changed.length} tempos reset to their researched BPMs.`),
      });
    }
    closeTempoMenu?.();
    closeTempoMenu = openContextMenu({ label: "Tempo options", items, x, y, signal, returnFocus: tempoInput });
  }
  let closeTempoMenu: (() => void) | undefined;

  const tempoField = mountTempoField({
    input: tempoInput,
    signal,
    announce,
    target: () => currentTempo().startTick,
    commit: library && ((bpm, startTick) => {
      void setTempos([{ startTick, bpm }], "edit", `Tempo set to ${formatBpm(bpm)} BPM.`);
    }),
    openMenu: library && ((x, y) => void openTempoMenu(x, y)),
  });

  playButton.addEventListener("click", togglePlayback, { signal });
  // Like a DAW's Go to Start: the playhead moves to the start and keeps playing, or stays stopped.
  startButton.addEventListener("click", () => {
    seek(0);
    announce("Start of the song.");
  }, { signal });
  metronomeButton.addEventListener("click", toggleMetronome, { signal });
  loopButton.addEventListener("click", toggleLoop, { signal });
  loopButton.addEventListener("contextmenu", event => {
    event.preventDefault();
    const box = loopButton.getBoundingClientRect();
    const fromKeyboard = event.clientX === 0 && event.clientY === 0;
    openLoopMenu(fromKeyboard ? box.left : event.clientX, fromKeyboard ? box.top : event.clientY, loopButton);
  }, { signal });
  document.addEventListener("keydown", event => {
    if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target instanceof HTMLElement ? event.target : undefined;
    const typing = target?.closest("input:not([type=range]), textarea, select, [contenteditable]");
    const key = event.key.toLowerCase();
    if ((key === "m" || key === "l") && !typing) {
      event.preventDefault();
      if (key === "m") toggleMetronome();
      else toggleLoop();
      return;
    }
    if (event.code !== "Space" || typingIn(target ?? null)) return;
    togglePlayback();
  }, { signal });
  // Left and right step through the notes while paused, unless a control that uses the arrows has focus (the ruler
  // steps bars, sliders and steppers change their values). During playback they do nothing: pause first.
  document.addEventListener("keydown", event => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target instanceof Element ? event.target : undefined;
    if (target?.closest("input, textarea, select, [contenteditable], [role=slider], [role=spinbutton], [role=menu]")) return;
    if (player.playing) return;
    event.preventDefault();
    stepThroughNotes(event.key === "ArrowRight" ? 1 : -1);
  }, { signal });

  timeline = mountTimeline({
    passage,
    ruler,
    playhead,
    signal,
    seek,
    pause: () => {
      const wasPlaying = player.playing;
      player.pause();
      updateTransport();
      refresh();
      return wasPlaying;
    },
    play: () => void play(),
  });

  strip = mountSectionStrip({
    passage,
    container: sectionMarkers,
    signal,
    seek: (seconds, label) => {
      seek(seconds);
      announce(`${label}, ${formatTime(seconds)}.`);
    },
    announce,
    save: library && (async sections => {
      animationId = await library.setSections(animationId, sections);
    }),
    history,
    researched: researched?.then(research => research?.sections),
    loop: loopSection,
    loopRange: () => loop,
  });

  const loopBand = mountLoopBand({
    passage,
    band: required("loop-band"),
    region: required("loop-region"),
    shade: required("loop-shade"),
    signal,
    loop: () => loop,
    set: (range, adjusted) => {
      // Moving or resizing a loop that's off keeps it off, ready for the Loop button or L.
      if (adjusted && loop && !loop.enabled) {
        applyLoop({ startTick: range[0], endTick: range[1], enabled: false }, `Loop set to ${describeLoop(passage, ...range).toLowerCase()}, off.`);
      } else setLoop(range);
    },
    openMenu: (x, y, seconds) => openLoopMenu(x, y, undefined, seconds),
  });
  applyLoop(loadLoop(identity));

  // Ctrl+Z and Ctrl+Y undo and redo the last edit, whether to the sections or the tempo.
  if (library) {
    document.addEventListener("keydown", event => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const target = event.target instanceof HTMLElement ? event.target : undefined;
      if (target?.closest("input:not([type=range]), textarea, [contenteditable]")) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      event.preventDefault();
      if (history.busy) return;
      const step = key === "y" || event.shiftKey ? "redo" : "undo";
      const edit = (step === "redo" ? history.redo : history.undo).pop();
      if (!edit) announce(step === "redo" ? "Nothing to redo." : "Nothing to undo.");
      else if (edit.kind === "sections") void strip?.restore(edit.sections, step);
      else {
        const message = step === "undo" ? "Undid the tempo change." : "Redid the tempo change.";
        const only = edit.tempos.length === 1 ? ` ${formatBpm(edit.tempos[0].bpm)} BPM.` : "";
        void setTempos(edit.tempos, step, message + only);
      }
    }, { signal });
  }
  boardControl = { setView, setLabels, canFit: true, hasKey, signal };
  metronomeButton.disabled = false;
  loopButton.disabled = false;
  speedControl = {
    speed: loadSpeed(identity),
    set(speed) {
      this.speed = saveSpeed(identity, speed);
      // Playing stops while the audio renders again at the new speed, then picks up where it was.
      const wasPlaying = player.setSpeed(this.speed / 100);
      announce(this.speed === defaultSpeed ? "Full speed." : `Practice speed ${this.speed}%.`);
      updateTransport();
      refresh();
      if (wasPlaying) void play();
    },
  };
  speedButton.disabled = false;
  showSpeed();
  showMetronome(metronomeButton);
  setView(viewMode);
  updateTransport();
  if (resume) {
    player.seek(timing.secondsAtTick(Math.min(resume.tick, timing.totalTicks)));
    announce(resume.message);
    if (resume.play) void play();
  }
  refresh();
  return () => {
    listeners.abort();
    if (frameId) cancelAnimationFrame(frameId);
    player.dispose();
    view.dispose();
  };
}

let unmountPlayer: (() => void) | undefined = mountEmpty();

/** Mounts a saved score in place of whatever is open. */
function reopen(json: string, id: string, resume?: Resume): void {
  show(readPassageJson(json), id, resume);
}

/** Mounts a passage, as recorded, in place of whatever is open. */
function show(passage: Passage, id: string, resume?: Resume): void {
  const previousPlayer = unmountPlayer;
  unmountPlayer = mount(passage, id, resume);
  previousPlayer?.();
}

const library = mountLibrary((json, id) => {
  history = new EditHistory();
  reopen(json, id);
});
