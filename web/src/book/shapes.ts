/**
 * Stamps that are one build in other blocks (catalog "shape", tools/shapes.py): shown as one stamp with palettes.
 */
import type { Stamp } from "./stampBook";

export type Shapes = {
  /** Every palette of a stamp's build by version and then in library order, itself included; just the stamp when it has no others. */
  palettesOf: (stamp: Stamp) => Stamp[];
  /** Different builds among these stamps. */
  count: (stamps: Stamp[]) => number;
  /** The palettes that stand for their build in the library, for builds that come in many. */
  covers: ReadonlySet<string>;
};

/** A build in at least this many palettes stands in the library in one of them, not always its first. */
export const MANY_PALETTES = 6;

/**
 * Packs give each house the same palettes in the same order, so showing the first of each makes a page of houses that
 * all look alike. Steps of the golden ratio through the palettes keep neighbors apart, and never change between visits.
 */
function coverOf(palettes: Stamp[], nth: number): Stamp {
  return palettes[Math.floor(((nth * (Math.sqrt(5) - 1)) / 2 % 1) * palettes.length)];
}

/** What a build's card is called: the build's own name, unless it was given another or has no other palettes. */
export function cardName(stamp: Pick<Stamp, "name" | "build">, palettes: number): string {
  return palettes > 1 && stamp.build && stamp.name.includes(stamp.build) ? stamp.build : stamp.name;
}

/** What a palette is called among the others of its build. */
export function paletteName(stamp: Pick<Stamp, "name" | "palette" | "paletteBlocks">): string {
  if (!stamp.palette || !stamp.name.endsWith(stamp.palette)) return stamp.name;
  return stamp.paletteBlocks ? `${stamp.palette}\n${stamp.paletteBlocks}` : stamp.palette;
}

/** A build's palettes by version, those without one first: [["Furnished", …], ["Empty", …]]. */
export function byVersion(palettes: Stamp[]): [string, Stamp[]][] {
  const versions = new Map<string, Stamp[]>();
  for (const stamp of palettes) {
    const version = stamp.version ?? "";
    versions.set(version, [...(versions.get(version) ?? []), stamp]);
  }
  const order = ["", "Furnished", "Empty", "Mirrored"];
  const place = (version: string) => (order.includes(version) ? order.indexOf(version) : order.length);
  return [...versions].sort(([a], [b]) => place(a) - place(b));
}

const keyOf = (stamp: Stamp) => stamp.shape ?? stamp.id;

export function indexShapes(stamps: Stamp[]): Shapes {
  const groups = new Map<string, Stamp[]>();
  for (const stamp of stamps) {
    if (!stamp.shape) continue;
    const group = groups.get(stamp.shape);
    if (group) group.push(stamp);
    else groups.set(stamp.shape, [stamp]);
  }
  for (const [shape, group] of groups) if (group.some(({ version }) => version)) groups.set(shape, byVersion(group).flatMap(([, some]) => some));
  const many = [...groups.values()].filter((group) => group.length >= MANY_PALETTES);
  return {
    covers: new Set(many.map((group, nth) => coverOf(group, nth).id)),
    palettesOf: (stamp) => (stamp.shape && groups.get(stamp.shape)) || [stamp],
    count: (some) => new Set(some.map(keyOf)).size,
  };
}

/** One stamp for each build, in the place of its first; the open one stands for its build, or else its cover if that is here. */
export function onePerShape(stamps: Stamp[], openId = "", covers: ReadonlySet<string> = new Set()): Stamp[] {
  const at = new Map<string, number>();
  const shown: Stamp[] = [];
  for (const stamp of stamps) {
    const key = keyOf(stamp);
    const index = at.get(key);
    if (index === undefined) {
      at.set(key, shown.length);
      shown.push(stamp);
    } else if (stamp.id === openId || (covers.has(stamp.id) && shown[index].id !== openId)) shown[index] = stamp;
  }
  return shown;
}

/** Where a stamp's build is among those shown, whichever palette stands for it; -1 when it is not. */
export function shapeIndex(shown: Stamp[], stamp: Stamp | null): number {
  return stamp ? shown.findIndex((other) => keyOf(other) === keyOf(stamp)) : -1;
}

/** Every picture is a card this share of its tile, alone or on a stack, so all builds show at one size. */
export const CARD = 0.86;
/** Least and most the card behind is turned, in degrees, and how far it and the picture slide apart, as shares of the tile. */
export const TURN = { least: 2, most: 7 };
export const SLIDE = { behind: 0.02, picture: 0.06 };

/**
 * How the cards behind a build with several palettes lie (`nth` 0 is just under the picture, 1 the lowest): each is
 * turned by `turn` degrees and slid out along [x, y], a direction of length 1. The golden ratio and the square root of
 * 2 spread both evenly without ever falling into step, so stacks differ but a build's own always looks the same,
 * whichever palette is on top, and its two cards are always turned well apart. They stay inside the tile, and off each
 * other's corners: an edge that ends right at a rounded corner would show through beside it as a stray gray mark.
 */
export function cardBehind(stamp: Pick<Stamp, "id" | "shape">, nth = 0): CardPlace {
  let seed = 0;
  for (const letter of stamp.shape ?? stamp.id) seed = (seed * 31 + letter.charCodeAt(0)) % 65521;
  // Few places will do, so each is used as it is, mirrored either way and both, by a part of the seed the search leaves alone.
  const [left, up] = [seed % 2 ? -1 : 1, Math.floor(seed / 2) % 2 ? -1 : 1];
  let start = starts.get(seed);
  if (start === undefined) {
    // Far apart for builds next to each other, which would otherwise end on the same place.
    const first = (seed * 7919) % 65521;
    start = first;
    while (start < first + MOST_TRIES && !clearOfCorners(cardAt(start), cardAt(start + 1))) start++;
    starts.set(seed, start);
  }
  const { turn, x, y } = cardAt(start + nth);
  return { turn: turn * left * up, x: x * left, y: y * up };
}

export type CardPlace = { turn: number; x: number; y: number };
/** Where a stack's search for its place ended, by what it began from. */
const starts = new Map<number, number>();
/** About one seed in 40 will do; from any of them the next is at most some 100 on. */
const MOST_TRIES = 200;
/** How far a lower card has to reach out past a corner over it, or else stay under it, as shares of the tile. */
const CORNER_ROOM = { front: 0.015, middle: 0.01, under: 0.01 };
/** How round the corners are, as a share of the tile; a square corner is this much outside the round one it is cut to. */
const ROUND = 0.045;
const CUT = ROUND * (Math.SQRT2 - 1);

/** How far a point lies inside a card (below 0: outside it), both from the middle of the tile. */
function inside(px: number, py: number, card: { turn: number; x: number; y: number }): number {
  const angle = (-card.turn * Math.PI) / 180;
  const [dx, dy] = [px - card.x, py - card.y];
  const across = Math.abs(dx * Math.cos(angle) - dy * Math.sin(angle)) - CARD / 2 + ROUND;
  const down = Math.abs(dx * Math.sin(angle) + dy * Math.cos(angle)) - CARD / 2 + ROUND;
  return ROUND - Math.hypot(Math.max(across, 0), Math.max(down, 0)) - Math.min(Math.max(across, down), 0);
}

function corners(card: { turn: number; x: number; y: number }): [number, number][] {
  const angle = (card.turn * Math.PI) / 180;
  const half = CARD / 2;
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [
    card.x + half * (a * Math.cos(angle) - b * Math.sin(angle)),
    card.y + half * (a * Math.sin(angle) + b * Math.cos(angle)),
  ]);
}

/** Whether no edge of a lower card ends at a corner that lies over it. */
export function clearOfCorners(behind: CardPlace, low: CardPlace): boolean {
  const front = { turn: 0, x: -behind.x * SLIDE.picture, y: -behind.y * SLIDE.picture };
  const [second, third] = [behind, low].map(({ turn, x, y }) => ({ turn, x: x * SLIDE.behind, y: y * SLIDE.behind }));
  const clear = (corner: [number, number], card: typeof front, room: number) => {
    const depth = inside(...corner, card);
    return depth >= room || depth <= -CUT - CORNER_ROOM.under;
  };
  return (
    corners(front).every((corner) => clear(corner, second, CORNER_ROOM.front) && clear(corner, third, CORNER_ROOM.front)) &&
    // Only the corners of the middle card that stick out from under the picture are seen.
    corners(second).every((corner) => inside(...corner, front) > 0 || clear(corner, third, CORNER_ROOM.middle))
  );
}

function cardAt(seed: number): CardPlace {
  const spread = (((seed * (Math.sqrt(5) - 1)) / 2) % 1) * 2 - 1;
  const way = 2 * Math.PI * ((seed * Math.SQRT2) % 1);
  return { turn: Math.sign(spread || 1) * (TURN.least + Math.abs(spread) * (TURN.most - TURN.least)), x: Math.cos(way), y: Math.sin(way) };
}

/** The corner of a card that says how many palettes its build has. */
export const countHtml = (palettes: number) => (palettes > 1 ? `<span class="card-count" title="${palettes} palettes">${palettes}</span>` : "");

/**
 * The class and style of a tile whose picture is a card, with others behind it when the build has more palettes (.cards in
 * styles.css). A drawn picture gets an outline; a photo from the game has a real sky, which cannot be told from the build.
 */
export function cardTile(stamp: Pick<Stamp, "id" | "shape" | "photos">, palettes: number): { cls: string; style: string } {
  const at = (slide: number) => `${(((1 - CARD) / 2 + slide) * 100).toFixed(2)}%`;
  const place = (name: string, x: number, y: number) => [`--${name}-x:${at(x)}`, `--${name}-y:${at(y)}`];
  const size = `--card:${CARD * 100}%`;
  const cls = stamp.photos ? "cards" : "cards outlined";
  if (palettes < 2) return { cls, style: [size, ...place("front", 0, 0)].join(";") };
  const { turn, x, y } = cardBehind(stamp);
  const low = cardBehind(stamp, 1);
  const front = place("front", -x * SLIDE.picture, -y * SLIDE.picture);
  const behind = place("behind", x * SLIDE.behind, y * SLIDE.behind);
  const lowest = [`--low-turn:${low.turn.toFixed(2)}deg`, ...place("low", low.x * SLIDE.behind, low.y * SLIDE.behind)];
  return { cls: `${cls} stacked`, style: [size, `--turn:${turn.toFixed(2)}deg`, ...front, ...behind, ...lowest].join(";") };
}
