export interface FretboardSpec {
  strings: readonly { name: string }[];
  fretCount: number;
  usedFrets: readonly number[];
  /** Frets on the player's instrument. Higher frets are drawn faded, as frets the player doesn't have. */
  playerFrets?: number;
  /** Told where the string names at the left edge are drawn, whenever the layout changes. */
  onLabelArea?: (area: LabelArea) => void;
}

/** The column of string names left of the nut, in CSS pixels from the canvas's top left corner. */
export interface LabelArea {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface FretboardNote {
  string: number;
  fret: number;
  pitch: string;
}

export type FretboardMode = "fit" | "full";

interface Fret {
  number: number;
  left: number;
  right: number;
  center: number;
}

interface Layout {
  left: number;
  right: number;
  nut: number | undefined;
  middle: number;
  height: number;
  numbersY: number;
  stringCount: number;
  frets: Fret[];
}

const inlays = new Set([3, 5, 7, 9, 12, 15, 17, 19, 21, 24]);
const face = '"Segoe UI", system-ui, sans-serif';
const figures = '"Cascadia Mono", Consolas, monospace';

// Columns run from fret 1. Open notes light their whole string, so they never widen the fitted range.
function fitRange({ fretCount, usedFrets }: FretboardSpec): [number, number] {
  const fretted = usedFrets.filter(fret => fret > 0);
  if (!fretted.length) return [1, Math.min(5, fretCount)];
  const [minimum, maximum] = fretted.reduce(
    ([low, high], fret) => [Math.min(low, fret), Math.max(high, fret)],
    [fretCount, 1]
  );
  let first = Math.max(1, minimum - 1);
  let last = Math.min(fretCount, maximum + 1);
  // Retain a few landmarks when an exercise stays near one position.
  while (last - first < 4 && (first > 1 || last < fretCount)) {
    first = Math.max(1, first - 1);
    last = Math.min(fretCount, last + 1);
  }
  return [first, last];
}

function makeLayout(
  width: number,
  height: number,
  stringCount: number,
  [first, last]: [number, number]
): Layout {
  const left = width < 680 ? 41 : 53;
  const right = width - (width < 680 ? 22 : 29);
  const fretNumbers = Array.from({ length: last - first + 1 }, (_, index) => first + index);
  // Equal-tempered spacing with a small readability floor on the narrowest frets.
  const weights = fretNumbers.map(fret => 0.32 + 0.68 * 2 ** (-(fret - first) / 12));
  const unit = (right - left) / weights.reduce((sum, weight) => sum + weight, 0);
  let x = left;
  const frets = fretNumbers.map((number, index) => {
    const start = x;
    x += weights[index] * unit;
    return { number, left: start, right: x, center: (start + x) / 2 };
  });
  const middle = (height + 21) / 2;
  const neckHeight = Math.min(height - 65, 233);
  return {
    left, right, stringCount, frets,
    nut: first === 1 ? left : undefined,
    middle,
    height: neckHeight,
    numbersY: middle - neckHeight / 2 - 22
  };
}

function boardHalfHeight(layout: Layout, x: number): number {
  const ratio = (x - layout.left) / (layout.right - layout.left);
  return (layout.height / 2) * (0.9 + 0.1 * ratio);
}

function stringY(layout: Layout, string: number, x: number): number {
  const position = string / Math.max(layout.stringCount - 1, 1);
  return layout.middle + (position - 0.5) * boardHalfHeight(layout, x) * 1.48;
}

function traceNeck(context: CanvasRenderingContext2D, layout: Layout): void {
  const left = layout.nut ?? layout.left;
  const { right, middle } = layout;
  const leftHeight = boardHalfHeight(layout, left);
  const rightHeight = boardHalfHeight(layout, right);
  const radius = 5;
  context.beginPath();
  context.moveTo(left + radius, middle - leftHeight);
  context.lineTo(right - radius, middle - rightHeight);
  context.quadraticCurveTo(right, middle - rightHeight, right, middle - rightHeight + radius);
  context.lineTo(right, middle + rightHeight - radius);
  context.quadraticCurveTo(right, middle + rightHeight, right - radius, middle + rightHeight);
  context.lineTo(left + radius, middle + leftHeight);
  context.quadraticCurveTo(left, middle + leftHeight, left, middle + leftHeight - radius);
  context.lineTo(left, middle - leftHeight + radius);
  context.quadraticCurveTo(left, middle - leftHeight, left + radius, middle - leftHeight);
  context.closePath();
}

function drawNeck(context: CanvasRenderingContext2D, layout: Layout): void {
  const { left, right, middle, height, nut } = layout;
  const top = middle - height / 2;
  const finish = context.createLinearGradient(0, top, 0, middle + height / 2);
  finish.addColorStop(0, "#282828");
  finish.addColorStop(0.12, "#1e1e1e");
  finish.addColorStop(0.53, "#242424");
  finish.addColorStop(0.94, "#181818");
  finish.addColorStop(1, "#222222");
  traceNeck(context, layout);
  context.save();
  context.shadowColor = "rgba(0, 0, 0, 0.52)";
  context.shadowBlur = 22;
  context.shadowOffsetY = 10;
  context.fillStyle = finish;
  context.fill();
  context.restore();

  context.save();
  context.clip();
  const grainCount = Math.floor(height / 2.5);
  for (let index = 0; index < grainCount; index += 1) {
    const y = top + index * 2.5;
    const wave = Math.sin(index * 2.7) * 2.4;
    context.strokeStyle = index % 3 === 0 ? "rgba(255,255,255,0.025)" : "rgba(0,0,0,0.065)";
    context.beginPath();
    context.moveTo(left, y);
    context.bezierCurveTo(left + (right - left) * 0.33, y + wave, left + (right - left) * 0.67, y - wave, right, y + 1);
    context.stroke();
  }

  for (const fret of layout.frets) {
    if (fret.number % 2 === 0) {
      context.fillStyle = "rgba(255,255,255,0.013)";
      context.fillRect(fret.left, top, fret.right - fret.left, height);
    }
    const x = fret.right;
    context.fillStyle = "rgba(0,0,0,0.44)";
    context.fillRect(x - 2, top, 4, height);
    context.fillStyle = "#484848";
    context.fillRect(x - 0.5, top, 1.5, height);
    context.fillStyle = "rgba(255,255,255,0.19)";
    context.fillRect(x - 0.25, top, 0.65, height);

    if (inlays.has(fret.number)) {
      const radius = Math.min(4.1, (fret.right - fret.left) * 0.18);
      const offsets = fret.number % 12 === 0 ? [-0.11, 0.11] : [0];
      for (const offset of offsets) {
        const y = middle + offset * height;
        context.beginPath();
        context.arc(fret.center, y, radius, 0, Math.PI * 2);
        context.fillStyle = "#5a5a5a";
        context.fill();
        context.strokeStyle = "#727272";
        context.lineWidth = 0.7;
        context.stroke();
        context.lineWidth = 1;
      }
    }
  }
  context.restore();
  traceNeck(context, layout);
  context.strokeStyle = "#434343";
  context.stroke();

  if (nut !== undefined) {
    const halfHeight = boardHalfHeight(layout, nut);
    const material = context.createLinearGradient(nut - 3, 0, nut + 4, 0);
    material.addColorStop(0, "#383838");
    material.addColorStop(0.43, "#a1a1a1");
    material.addColorStop(1, "#565656");
    context.fillStyle = material;
    context.beginPath();
    context.roundRect(nut - 2.5, middle - halfHeight, 6, halfHeight * 2, 2);
    context.fill();
  }
}

// Fades the frets beyond the player's instrument, so a passage that needs them is obvious from the start.
function drawMissingFrets(context: CanvasRenderingContext2D, layout: Layout, playerFrets: number): void {
  const missing = layout.frets.filter(fret => fret.number > playerFrets);
  if (!missing.length) return;
  const start = missing[0].left;
  const end = layout.right;
  const shade = context.createLinearGradient(start, 0, start + Math.min(40, end - start), 0);
  shade.addColorStop(0, "rgba(13,13,13,0.4)");
  shade.addColorStop(1, "rgba(13,13,13,0.68)");
  context.save();
  traceNeck(context, layout);
  context.clip();
  context.fillStyle = shade;
  context.fillRect(start, 0, end - start + 1, layout.middle * 2 + layout.height);
  context.restore();
}

function drawFurniture(
  context: CanvasRenderingContext2D,
  layout: Layout,
  strings: FretboardSpec["strings"],
  playerFrets: number
): void {
  const { left, right, frets, numbersY, stringCount } = layout;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font = `600 11px ${figures}`;
  for (const fret of frets) {
    context.fillStyle = fret.number > playerFrets ? "#454545" : inlays.has(fret.number) ? "#ababab" : "#777777";
    context.fillText(String(fret.number), fret.center, numbersY);
  }

  strings.forEach(({ name }, string) => {
    const leftY = stringY(layout, string, left);
    const rightY = stringY(layout, string, right);
    const thickness = 0.78 + (string / Math.max(stringCount - 1, 1)) * 1.7;
    const steel = context.createLinearGradient(left, 0, right, 0);
    steel.addColorStop(0, layout.nut === undefined ? "#555555" : "#717171");
    steel.addColorStop(0.18, "#828282");
    steel.addColorStop(0.9, "#717171");
    steel.addColorStop(1, "#505050");
    context.strokeStyle = "rgba(0,0,0,0.7)";
    context.lineWidth = thickness + 1.2;
    context.beginPath();
    context.moveTo(left, leftY + 0.85);
    context.lineTo(right, rightY + 0.85);
    context.stroke();
    context.strokeStyle = steel;
    context.lineWidth = thickness;
    context.beginPath();
    context.moveTo(left, leftY);
    context.lineTo(right, rightY);
    context.stroke();
    context.font = `650 13px ${face}`;
    context.fillStyle = "#b5b5b5";
    context.fillText(name, labelX(layout), leftY);
  });
  context.lineWidth = 1;
}

/** A double sharp or flat as its single symbol, 𝄪 or 𝄫, so it fits the badge like any other accidental. */
function badgeName(pitch: string): string {
  return pitch.replace("♯♯", "𝄪").replace("♭♭", "𝄫");
}

function labelX(layout: Layout): number {
  return layout.left * 0.41;
}

function labelArea(layout: Layout): LabelArea {
  const x = labelX(layout);
  const half = Math.max(14, x - 3);
  const top = stringY(layout, 0, layout.left) - 15;
  const bottom = stringY(layout, layout.stringCount - 1, layout.left) + 15;
  return { left: x - half, top, width: half * 2, height: bottom - top };
}

function strokeString(context: CanvasRenderingContext2D, layout: Layout, string: number, style: string | CanvasGradient, width: number): void {
  context.strokeStyle = style;
  context.lineWidth = width;
  context.beginPath();
  context.moveTo(layout.left, stringY(layout, string, layout.left));
  context.lineTo(layout.right, stringY(layout, string, layout.right));
  context.stroke();
}

// An open note lights its whole visible string: a bright flash that sweeps away from the nut on the attack,
// then a steady glow while the note sounds. Its name replaces the string label at the left edge.
function drawOpenNote(
  context: CanvasRenderingContext2D,
  layout: Layout,
  note: FretboardNote,
  attack: number
): void {
  const { left, right, stringCount } = layout;
  const string = note.string;
  const thickness = 0.78 + (string / Math.max(stringCount - 1, 1)) * 1.7;
  context.save();
  // Keep the light on the neck, so it ends at the nut or the edge of the view.
  traceNeck(context, layout);
  context.clip();

  // Soft light spilling onto the board around the string.
  strokeString(context, layout, string, `rgba(255,255,255,${0.05 + attack * 0.09})`, 22 + attack * 14);
  strokeString(context, layout, string, `rgba(255,255,255,${0.1 + attack * 0.16})`, 9 + attack * 6);

  // The string itself, glowing white.
  context.shadowColor = `rgba(255,255,255,${0.75 + attack * 0.25})`;
  context.shadowBlur = 9 + attack * 12;
  strokeString(context, layout, string, `rgba(255,255,255,${0.78 + attack * 0.22})`, thickness + 1.2 + attack);
  context.shadowBlur = 0;

  // A bright band travels outward from the nut as the attack fades.
  if (attack > 0) {
    const center = left + (right - left) * (1 - attack);
    const reach = (right - left) * 0.16;
    for (const [alpha, width] of [[0.32, 30], [0.9, 7]]) {
      const sweep = context.createLinearGradient(center - reach, 0, center + reach, 0);
      sweep.addColorStop(0, "rgba(255,255,255,0)");
      sweep.addColorStop(0.5, `rgba(255,255,255,${alpha * Math.min(1, attack * 1.6)})`);
      sweep.addColorStop(1, "rgba(255,255,255,0)");
      strokeString(context, layout, string, sweep, width);
    }
  }
  context.restore();

  // Name badge over the string label, matching the fretted note markers.
  const x = labelX(layout);
  const y = stringY(layout, string, left);
  const radius = Math.min(11.5, x - 4);
  const haloRadius = radius + 12 + attack * 10;
  const halo = context.createRadialGradient(x, y, radius * 0.7, x, y, haloRadius);
  halo.addColorStop(0, `rgba(255,255,255,${0.2 + attack * 0.25})`);
  halo.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = halo;
  context.fillRect(x - haloRadius, y - haloRadius, haloRadius * 2, haloRadius * 2);
  const lens = context.createLinearGradient(0, y - radius, 0, y + radius);
  lens.addColorStop(0, "#ffffff");
  lens.addColorStop(1, "#cbcbcb");
  context.fillStyle = lens;
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = "#171717";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font = `750 10px ${figures}`;
  context.fillText(badgeName(note.pitch), x, y + 0.4, radius * 1.68);
  context.lineWidth = 1;
}

function drawNote(
  context: CanvasRenderingContext2D,
  layout: Layout,
  note: FretboardNote,
  attack: number
): void {
  if (note.string < 0 || note.string >= layout.stringCount) return;
  if (note.fret === 0) {
    drawOpenNote(context, layout, note, attack);
    return;
  }
  const fret = layout.frets.find(column => column.number === note.fret);
  if (!fret || note.string < 0 || note.string >= layout.stringCount) return;
  const x = fret.center;
  const y = stringY(layout, note.string, x);
  const width = fret.right - fret.left;
  const radius = Math.min(15, Math.max(10.8, width * 0.34));
  const haloRadius = radius + 18 + attack * 16;
  const halo = context.createRadialGradient(x, y, radius * 0.7, x, y, haloRadius);
  halo.addColorStop(0, `rgba(255,255,255,${0.23 + attack * 0.28})`);
  halo.addColorStop(0.44, `rgba(255,255,255,${0.11 + attack * 0.08})`);
  halo.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = halo;
  context.fillRect(x - haloRadius, y - haloRadius, haloRadius * 2, haloRadius * 2);

  context.strokeStyle = "rgba(255,255,255,0.75)";
  context.lineWidth = 1.45;
  context.beginPath();
  context.moveTo(fret.left + 2.2, stringY(layout, note.string, fret.left + 2.2));
  context.lineTo(fret.right - 2.2, stringY(layout, note.string, fret.right - 2.2));
  context.stroke();

  context.lineWidth = 1;
  context.strokeStyle = `rgba(255,255,255,${0.23 + attack * 0.23})`;
  context.beginPath();
  context.arc(x, y, radius + 3.25 + attack * 3.5, 0, Math.PI * 2);
  context.stroke();

  const lens = context.createLinearGradient(0, y - radius, 0, y + radius);
  lens.addColorStop(0, "#ffffff");
  lens.addColorStop(1, "#cbcbcb");
  context.fillStyle = lens;
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = "#171717";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font = `750 ${radius > 13 ? 11 : 9}px ${figures}`;
  context.fillText(badgeName(note.pitch), x, y + 0.4, radius * 1.68);
}

export class FretboardView {
  private readonly context: CanvasRenderingContext2D;
  private readonly backdrop: HTMLCanvasElement;
  private readonly backdropContext: CanvasRenderingContext2D;
  private readonly observer: ResizeObserver;
  private readonly fittedRange: [number, number];
  private layout: Layout | undefined;
  private mode: FretboardMode = "fit";
  private note: FretboardNote | undefined;
  private attack = 0;
  private width = 0;
  private height = 0;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly spec: FretboardSpec) {
    const context = canvas.getContext("2d");
    this.backdrop = canvas.ownerDocument.createElement("canvas");
    const backdropContext = this.backdrop.getContext("2d");
    if (!context || !backdropContext) throw new Error("The fretboard canvas could not be initialized.");
    this.context = context;
    this.backdropContext = backdropContext;
    this.fittedRange = fitRange(spec);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.resize();
  }

  setMode(mode: FretboardMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.drawBackdrop();
  }

  setNote(note: FretboardNote | undefined, attack: number): void {
    const pulse = note ? Math.round(Math.max(0, Math.min(1, attack)) * 100) / 100 : 0;
    if (this.note === note && this.attack === pulse) return;
    this.note = note;
    this.attack = pulse;
    this.draw();
  }

  dispose(): void {
    this.observer.disconnect();
  }

  private resize(): void {
    const { width, height } = this.canvas.getBoundingClientRect();
    if (width < 130 || height < 100) return;
    const scale = Math.min(this.canvas.ownerDocument.defaultView?.devicePixelRatio || 1, 2.5);
    if (this.width === width && this.height === height &&
        this.canvas.width === Math.round(width * scale) && this.canvas.height === Math.round(height * scale)) return;
    this.width = width;
    this.height = height;
    this.canvas.width = this.backdrop.width = Math.round(width * scale);
    this.canvas.height = this.backdrop.height = Math.round(height * scale);
    const scaleX = this.canvas.width / width;
    const scaleY = this.canvas.height / height;
    this.context.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    this.backdropContext.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    this.drawBackdrop();
  }

  private drawBackdrop(): void {
    if (!this.width || !this.height) return;
    const range: [number, number] = this.mode === "full" ? [1, this.spec.fretCount] : this.fittedRange;
    this.layout = makeLayout(this.width, this.height, this.spec.strings.length, range);
    this.backdropContext.clearRect(0, 0, this.width, this.height);
    drawNeck(this.backdropContext, this.layout);
    const playerFrets = this.spec.playerFrets ?? Infinity;
    drawFurniture(this.backdropContext, this.layout, this.spec.strings, playerFrets);
    drawMissingFrets(this.backdropContext, this.layout, playerFrets);
    this.spec.onLabelArea?.(labelArea(this.layout));
    this.draw();
  }

  private draw(): void {
    if (!this.layout) return;
    this.context.clearRect(0, 0, this.width, this.height);
    this.context.drawImage(this.backdrop, 0, 0, this.width, this.height);
    if (this.note) drawNote(this.context, this.layout, this.note, this.attack);
  }
}
