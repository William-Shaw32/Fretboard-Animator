import { PassagePlayer } from "./audio.js";
import { FretboardView, type FretboardMode } from "./fretboard.js";
import { mountLibrary } from "./library-view.js";
import { noteAt, readPassageJson, type Passage, type TimedNote } from "./score.js";

function required<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing interface control: ${id}`);
  return element as T;
}

function updateText(id: string, value: string): void {
  const element = document.getElementById(id);
  if (element) element.textContent = value;
}

// Frets on the player's own instrument. The full view always shows this many, whatever the animation's
// fretCount, which only bounds the frets a score may use. A future setting can let the player change it.
const playerFretCount = 20;

// Matches the library's limit (maxSectionLabelLength in library.cts), so the field stops where a save would fail.
const maxSectionLabelLength = 80;

// The metronome setting outlives each mounted animation, so it stays on when another one opens.
let metronomeOn = false;

function formatTime(seconds: number): string {
  const total = Math.floor(seconds + 0.001);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function mount(passage: Passage, id: string): () => void {
  let animationId = id;
  const canvas = required<HTMLCanvasElement>("fretboard");
  const playButton = required<HTMLButtonElement>("play-button");
  const replayButton = required<HTMLButtonElement>("replay-button");
  const progress = required<HTMLInputElement>("progress");
  const sectionMarkers = required("section-markers");
  const playLabel = required("play-label");
  const elapsed = required("elapsed");
  const barReadout = required("bar-readout");
  const sectionReadout = required("section-readout");
  const sectionReadoutGroup = required("section-readout-group");
  const noteReadout = required("note-readout");
  const status = required("transport-status");
  const fitButton = required<HTMLButtonElement>("fit-button");
  const fullButton = required<HTMLButtonElement>("full-button");
  const metronomeButton = required<HTMLButtonElement>("metronome-button");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const listeners = new AbortController();
  const { signal } = listeners;
  const initialView = canvas.dataset.view === "full" ? "full" : "fit";
  const usedFrets = passage.notes.map(note => note.fret);
  const view = new FretboardView(canvas, {
    strings: passage.tuning,
    // A passage that goes past the player's neck gets a longer neck for the whole animation,
    // with the extra frets faded, so the player sees from the start that their instrument is short.
    fretCount: Math.max(playerFretCount, ...usedFrets),
    usedFrets,
    playerFrets: playerFretCount
  });

  updateText("piece-title", passage.title);
  updateText("piece-credit", passage.artist);
  const instrument = passage.performer ? `${passage.performer} on ${passage.instrument.toLowerCase()}` : passage.instrument;
  updateText("piece-detail", `${instrument} · ${passage.bpm} BPM`);
  updateText("piece-range", [passage.section, passage.recordingRange].filter(Boolean).join(" · "));
  const tuning = required("tuning-readout");
  tuning.title = [...passage.tuning].reverse().map(string => string.name).join(" · ");
  tuning.textContent = tuning.title;
  updateText("duration", formatTime(passage.duration));
  canvas.setAttribute("aria-label", `${passage.tuning.length}-string ${passage.instrument.toLowerCase()} fretboard`);
  noteReadout.textContent = "—";
  status.classList.add("sr-only");
  status.textContent = "Ready";

  const player = new PassagePlayer(passage, () => {
    updateTransport();
    refresh();
    status.textContent = "Playback finished.";
  });
  player.setMetronome(metronomeOn);
  const beatDuration = 60 / passage.bpm;

  let frameId = 0;
  let starting = false;
  let scrub: { pointerId: number; resume: boolean } | undefined;
  let shownNote: TimedNote | undefined;
  let shownBar = 0;
  let shownTime = "";
  let shownTick = -1;
  let shownAttack = 0;
  let shownBeat = -1;
  let shownDownbeat = false;
  let shownSection = -2;
  const sectionButtons: HTMLButtonElement[] = [];

  function updateTransport(): void {
    playButton.disabled = starting;
    replayButton.disabled = starting;
    playLabel.textContent = player.playing ? "Pause" : "Play";
    playButton.setAttribute("aria-label", player.playing ? "Pause" : "Play");
    playButton.querySelector("[data-play-icon]")?.toggleAttribute("hidden", player.playing);
    playButton.querySelector("[data-pause-icon]")?.toggleAttribute("hidden", !player.playing);
  }

  function render(): void {
    const position = player.position;
    const ratio = position / passage.duration;
    const progressTick = Math.round(ratio * Number(progress.max));
    if (shownTick !== progressTick) {
      shownTick = progressTick;
      progress.valueAsNumber = progressTick;
      progress.style.setProperty("--progress-fill", `${ratio * 100}%`);
    }
    const time = formatTime(position);
    if (shownTime !== time) {
      shownTime = time;
      elapsed.textContent = time;
      progress.setAttribute("aria-valuetext", `${time} of ${formatTime(passage.duration)}`);
    }
    const bar = Math.min(passage.bars.length, Math.floor(position / passage.barDuration + 1e-8) + 1);
    if (shownBar !== bar) {
      shownBar = bar;
      barReadout.textContent = `${String(bar).padStart(2, "0")} / ${String(passage.bars.length).padStart(2, "0")}`;
    }
    // The current section is the last one that has started. Before the first marker there is none.
    let section = -1;
    while (section + 1 < passage.sections.length && passage.sections[section + 1].startSeconds <= position + 1e-9) section++;
    if (shownSection !== section) {
      sectionButtons[shownSection]?.removeAttribute("aria-current");
      sectionButtons[section]?.setAttribute("aria-current", "true");
      sectionReadout.textContent = passage.sections[section]?.label ?? "—";
      shownSection = section;
    }
    const note = noteAt(passage, position);
    const attack = note && player.playing && !reduceMotion.matches
      ? Math.max(0, 1 - (position - note.start) / 0.105)
      : 0;
    if (shownNote !== note || shownAttack !== attack) {
      view.setNote(note, attack);
      shownAttack = attack;
    }
    // The light pulses on each click while playing, and stays lit while paused or with reduced motion.
    let beatLevel = metronomeOn ? 1 : 0;
    let downbeat = false;
    if (metronomeOn && player.playing && !reduceMotion.matches) {
      const beats = position / beatDuration + 1e-9;
      const beat = Math.floor(beats);
      beatLevel = Math.max(0, 1 - (beats - beat) / 0.3);
      downbeat = beat % passage.beatsPerBar === 0;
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
    if (shownNote !== note) {
      shownNote = note;
      noteReadout.textContent = note
        ? `${note.pitch}${note.octave} · ${passage.tuning[note.string].name} string · ${note.fret === 0 ? "Open" : `Fret ${note.fret}`}`
        : "—";
    }
  }

  function animate(): void {
    frameId = 0;
    refresh();
  }

  function refresh(): void {
    render();
    if (player.playing && !frameId) frameId = requestAnimationFrame(animate);
    if (!player.playing && frameId) {
      cancelAnimationFrame(frameId);
      frameId = 0;
    }
  }

  function seek(position: number): void {
    player.seek(position);
    updateTransport();
    refresh();
  }

  function showSectionLabel(index: number): void {
    const { label } = passage.sections[index];
    const button = sectionButtons[index];
    button.title = `${label}\nDouble-click to rename`;
    button.setAttribute("aria-label", `Jump to ${label}`);
    button.setAttribute("aria-keyshortcuts", "F2");
    button.querySelector(".section-marker-label")!.textContent = label;
    if (shownSection === index) sectionReadout.textContent = label;
  }

  // Renaming edits the label in place: Enter or clicking away saves it to the library, and Escape cancels.
  let renaming = false;
  function startRename(index: number): void {
    if (renaming || !library) return;
    renaming = true;
    const section = passage.sections[index];
    const button = sectionButtons[index];
    const input = document.createElement("input");
    input.type = "text";
    input.className = "section-rename";
    input.value = section.label;
    input.maxLength = maxSectionLabelLength;
    input.spellcheck = false;
    input.setAttribute("aria-label", `Rename ${section.label}`);
    // Give a short section room to type, and keep the field inside the strip.
    const room = sectionMarkers.clientWidth;
    const width = Math.min(room, Math.max(button.offsetWidth, 160));
    input.style.width = `${width}px`;
    input.style.left = `${Math.min(button.offsetLeft, room - width)}px`;
    button.classList.add("renaming");
    sectionMarkers.append(input);
    input.focus();
    input.select();

    let finished = false;
    const finish = (save: boolean, refocus: boolean): void => {
      if (finished) return;
      finished = true;
      const name = input.value.trim();
      input.remove();
      button.classList.remove("renaming");
      if (refocus) button.focus({ preventScroll: true });
      if (save && name && name !== section.label) void saveSectionName(index, name);
      else renaming = false;
    };
    input.addEventListener("keydown", event => {
      event.stopPropagation();
      if (event.key === "Enter") finish(true, true);
      else if (event.key === "Escape") finish(false, true);
      else return;
      event.preventDefault();
    }, { signal });
    input.addEventListener("blur", () => finish(true, false), { signal });
  }

  async function saveSectionName(index: number, name: string): Promise<void> {
    const section = passage.sections[index];
    const previous = section.label;
    // Show the new name at once, and put the old one back if the library can't save it.
    section.label = name;
    showSectionLabel(index);
    try {
      animationId = await library!.renameSection(animationId, index, name);
      if (signal.aborted) return;
      status.classList.add("sr-only");
      status.textContent = `Renamed ${previous} to ${name}.`;
    } catch (error) {
      console.error("Could not rename the section.", error);
      if (signal.aborted) return;
      section.label = previous;
      showSectionLabel(index);
      status.classList.remove("sr-only");
      status.textContent = `Couldn't rename ${previous}. The library wasn't changed.`;
    } finally {
      renaming = false;
    }
  }

  async function play(): Promise<void> {
    if (starting) return;
    starting = true;
    updateTransport();
    try {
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
      if (!signal.aborted) {
        updateTransport();
        refresh();
      }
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

  function toggleMetronome(): void {
    metronomeOn = !metronomeOn;
    player.setMetronome(metronomeOn);
    metronomeButton.setAttribute("aria-pressed", String(metronomeOn));
    status.textContent = metronomeOn ? "Metronome on." : "Metronome off.";
    refresh();
  }

  function setView(mode: FretboardMode): void {
    view.setMode(mode);
    canvas.dataset.view = mode;
    fitButton.setAttribute("aria-pressed", String(mode === "fit"));
    fullButton.setAttribute("aria-pressed", String(mode === "full"));
  }

  playButton.addEventListener("click", togglePlayback, { signal });
  replayButton.addEventListener("click", () => {
    player.seek(0);
    void play();
  }, { signal });
  fitButton.addEventListener("click", () => setView("fit"), { signal });
  fullButton.addEventListener("click", () => setView("full"), { signal });
  metronomeButton.addEventListener("click", toggleMetronome, { signal });
  document.addEventListener("keydown", event => {
    if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target instanceof HTMLElement ? event.target : undefined;
    if (event.key.toLowerCase() === "m" && !target?.closest("input:not([type=range]), textarea, select, [contenteditable]")) {
      event.preventDefault();
      toggleMetronome();
      return;
    }
    if (event.code !== "Space" || target?.closest("button, input, a, textarea, select, [contenteditable]")) return;
    event.preventDefault();
    togglePlayback();
  }, { signal });

  progress.addEventListener("pointerdown", event => {
    if (event.button !== 0 || scrub) return;
    scrub = { pointerId: event.pointerId, resume: player.playing };
    player.pause();
    updateTransport();
    refresh();
  }, { signal });
  progress.addEventListener("input", () => {
    seek(progress.valueAsNumber / Number(progress.max) * passage.duration);
  }, { signal });
  function finishScrub(event: PointerEvent): void {
    if (!scrub || scrub.pointerId !== event.pointerId) return;
    const { resume } = scrub;
    scrub = undefined;
    if (resume && player.position < passage.duration) void play();
  }
  window.addEventListener("pointerup", finishScrub, { signal });
  window.addEventListener("pointercancel", finishScrub, { signal });

  const markerButtons = document.createDocumentFragment();
  const totalTicks = passage.bars.length * passage.beatsPerBar * passage.ticksPerBeat;
  for (const [index, section] of passage.sections.entries()) {
    const endTick = passage.sections[index + 1]?.startTick ?? totalTicks;
    const button = document.createElement("button");
    button.className = "section-marker";
    button.type = "button";
    button.style.left = `${100 * (section.startTick / totalTicks)}%`;
    button.style.right = `${100 * ((totalTicks - endTick) / totalTicks)}%`;
    const label = document.createElement("span");
    label.className = "section-marker-label";
    button.append(label);

    button.addEventListener("click", () => {
      seek(section.startSeconds);
      status.classList.add("sr-only");
      status.textContent = `${section.label}, ${formatTime(section.startSeconds)}.`;
    }, { signal });
    button.addEventListener("dblclick", () => startRename(index), { signal });
    button.addEventListener("keydown", event => {
      if (event.key !== "F2") return;
      event.preventDefault();
      startRename(index);
    }, { signal });
    markerButtons.append(button);
    sectionButtons.push(button);
    showSectionLabel(index);
  }
  sectionMarkers.replaceChildren(markerButtons);
  sectionMarkers.hidden = passage.sections.length === 0;
  sectionReadoutGroup.hidden = passage.sections.length === 0;

  progress.disabled = false;
  fitButton.disabled = false;
  fullButton.disabled = false;
  metronomeButton.disabled = false;
  metronomeButton.setAttribute("aria-pressed", String(metronomeOn));
  setView(initialView);
  updateTransport();
  refresh();
  return () => {
    listeners.abort();
    if (frameId) cancelAnimationFrame(frameId);
    player.dispose();
    view.dispose();
  };
}

let unmountPlayer: (() => void) | undefined;
const library = mountLibrary((json, id) => {
  const passage = readPassageJson(json);
  const previousPlayer = unmountPlayer;
  unmountPlayer = mount(passage, id);
  previousPlayer?.();
});
