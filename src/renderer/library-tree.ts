export interface AnimationSummary {
  id: string;
  title: string;
  artist: string;
  instrument: string;
  section: string;
  performer?: string;
  recordingRange?: string;
}

/** How the tree is nested. The same animations can be shown in any grouping. */
export type Grouping = "artist" | "song" | "instrument" | "none";
/** The order within each level. */
export type SortOrder = "name" | "added" | "opened";

export interface TreeOptions {
  grouping: Grouping;
  sort: SortOrder;
  /** Show only this instrument, or every instrument when empty. */
  instrument: string;
  query: string;
  /** When each animation was last opened, by `animationKey`. */
  openedAt: Readonly<Record<string, number>>;
}

export interface AnimationLeaf {
  kind: "animation";
  animation: AnimationSummary;
  /** The song title is shown unless a song group above already shows it. */
  showTitle: boolean;
  /** The artist is shown unless a group above already shows it. */
  showArtist: boolean;
}

export interface TreeGroup {
  kind: "group";
  /** Unique among all groups of one grouping, so it can remember being open or closed. */
  key: string;
  level: "artist" | "song" | "instrument";
  label: string;
  /** The artist under a song title, when no artist group above shows it. */
  detail?: string;
  /** Animations inside, after search and filter. */
  count: number;
  /** While searching, open this group to show what matched. */
  openForSearch: boolean;
  children: TreeNode[];
}

export type TreeNode = AnimationLeaf | TreeGroup;

export interface LibraryTree {
  nodes: TreeNode[];
  /** Animations shown, after search and filter. */
  shown: number;
}

const levels: Record<Grouping, TreeGroup["level"][]> = {
  artist: ["artist", "song"],
  song: ["song"],
  instrument: ["instrument", "song"],
  none: [],
};

/** Lowercase with accents removed, so "zoe" finds "Zoë". */
export function normalizeText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function words(query: string): string[] {
  return normalizeText(query).split(/\s+/).filter(Boolean);
}

function matches(text: string, terms: readonly string[]): boolean {
  const haystack = normalizeText(text);
  return terms.every(term => haystack.includes(term));
}

/** Identifies an animation across section edits, which change its ID but not what it is. */
export function animationKey(animation: AnimationSummary): string {
  return JSON.stringify([animation.artist, animation.title, animation.instrument, animation.section, animation.recordingRange ?? ""]);
}

/** Instrument names match regardless of case, and are shown as first saved. */
export function instrumentKey(instrument: string): string {
  return normalizeText(instrument.trim());
}

const compareText = (a: string, b: string): number => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });

function groupValue(animation: AnimationSummary, level: TreeGroup["level"]): { id: string; label: string } {
  if (level === "artist") return { id: instrumentKey(animation.artist), label: animation.artist };
  if (level === "instrument") return { id: instrumentKey(animation.instrument), label: animation.instrument };
  return { id: JSON.stringify([instrumentKey(animation.artist), instrumentKey(animation.title)]), label: animation.title };
}

/**
 * Builds the library tree: grouping sets the nesting, the instrument filter and search decide which animations
 * appear, and the sort orders each level. A song with one animation shows as that animation, without a group.
 */
export function buildLibraryTree(animations: readonly AnimationSummary[], options: TreeOptions): LibraryTree {
  const terms = words(options.query);
  const instrument = instrumentKey(options.instrument);
  // The library lists the newest first, so the position is the order in which animations were added.
  const added = new Map(animations.map((animation, index) => [animation, index]));
  const opened = (animation: AnimationSummary): number => options.openedAt[animationKey(animation)] ?? -Infinity;
  const shown = animations.filter(animation =>
    (!instrument || instrumentKey(animation.instrument) === instrument) &&
    matches([animation.title, animation.artist, animation.performer, animation.instrument, animation.section,
      animation.recordingRange].filter(Boolean).join(" "), terms));

  const compareAnimations = (a: AnimationSummary, b: AnimationSummary): number => {
    if (options.sort === "opened" && opened(a) !== opened(b)) return opened(b) - opened(a);
    if (options.sort !== "name") return added.get(a)! - added.get(b)!;
    return compareText(a.title, b.title) || compareText(a.artist, b.artist) || compareText(a.instrument, b.instrument) ||
      compareText(a.section, b.section) || added.get(a)! - added.get(b)!;
  };

  const build = (members: AnimationSummary[], depth: number, path: string[], above: Set<TreeGroup["level"]>): TreeNode[] => {
    const level = levels[options.grouping][depth];
    if (!level) {
      return [...members].sort(compareAnimations).map(animation => ({
        kind: "animation", animation, showTitle: !above.has("song"), showArtist: !above.has("artist") && !above.has("song"),
      }));
    }
    const groups = new Map<string, { label: string; members: AnimationSummary[] }>();
    for (const animation of members) {
      const { id, label } = groupValue(animation, level);
      const group = groups.get(id) ?? { label, members: [] };
      group.members.push(animation);
      groups.set(id, group);
    }
    // While searching, a group opens to show its matches, unless the search already matched the groups above it.
    const openForSearch = terms.length > 0 && !matches(path.join(" "), terms);
    const nodes = [...groups].map(([id, group]): TreeNode & { first: AnimationSummary } => {
      const first = [...group.members].sort(compareAnimations)[0];
      if (level === "song" && group.members.length === 1) {
        return { kind: "animation", animation: first, showTitle: true, showArtist: !above.has("artist"), first };
      }
      const key = `${options.grouping}:${[...path, id].join("/")}`;
      const below = new Set(above).add(level);
      return {
        kind: "group", key, level, label: group.label, count: group.members.length, openForSearch, first,
        detail: level === "song" && !above.has("artist") ? first.artist : undefined,
        children: build(group.members, depth + 1, [...path, group.label], below),
      };
    });
    nodes.sort((a, b) => {
      if (options.sort === "name") {
        const label = (node: TreeNode): string => node.kind === "group" ? node.label : node.animation.title;
        return compareText(label(a), label(b)) || compareAnimations(a.first, b.first);
      }
      return compareAnimations(a.first, b.first);
    });
    return nodes.map(({ first: _first, ...node }) => node as TreeNode);
  };

  return { nodes: build(shown, 0, [], new Set()), shown: shown.length };
}
