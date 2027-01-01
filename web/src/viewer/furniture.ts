/** Furniture stamps put into a house: lifted off the bit of floor and wall they stand on, turned, and set in a room. */
import { baseName, idxXyz } from "../schem/meshBuild";
import type { BlockContents } from "../schem/blockSettings";
import { standItems, type Stand } from "../schem/armorStand";
import { itemIdFromState } from "../schem/itemId";
import type { SchematicVolume } from "../schem/parseSchem";
import { turnedPlace, turnStand, turnState } from "../schem/turnState";
import { itemsFor } from "./blockSwap";
import { PASSABLE, spacesIn, type FloorPlan } from "./floors";
import { usesOf } from "./placement";
import { USED } from "./rooms";

/** One block of a piece; `from` is its place in the stamp. A `y` below 0 is sunk in the floor. */
type PieceBlock = { x: number; y: number; z: number; state: string; from: number; contents?: BlockContents };

/** A stamp without its floor and walls, its front to the south until it is turned. */
export type Piece = {
  width: number;
  height: number;
  length: number;
  blocks: PieceBlock[];
  stands: Stand[];
  /** Where the stamp's own corner is, from the piece's. */
  origin: [number, number, number];
  /** How wide and long the whole stamp is. */
  stampSize: [number, number];
  /** Has a back, to go against a wall. */
  backed: boolean;
  /** Hangs on what is behind it: without a wall there, some of it would fall. */
  fixed: boolean;
  /** Hangs from the ceiling. */
  hangs: boolean;
  /** Which of its blocks are something to use, like a bed or a chest. */
  uses: number[];
};

/** A piece in a house. `x` and `z` are its corner once turned, `y` the layer it stands in, `idea` the room idea it came with. */
export type Placed = { stamp: string; x: number; y: number; z: number; turn: number; idea?: string };

const WORKS = /^minecraft:(.*piston|piston_head|redstone_wire|repeater|comparator|observer)$/;
const CLEAR_WALL = /(glass|glass_pane|_froglight|sea_lantern|air)$/;
/** Falls off without a block behind it. */
const NEEDS_WALL = /(_wall_(sign|banner|fan|head|skull|torch)|wall_(torch|sign|banner)|ladder)\b|_button\[.*face=wall/;
const isAir = (state: string) => baseName(state).endsWith("air");

/**
 * Take a piece out of its stamp. Stamps of furniture stand on a layer of floor, and often have a wall behind them of a
 * block found nowhere else in them. Null for one with works under the floor. `isPlain` says which are plain full blocks.
 */
export function liftPiece(volume: SchematicVolume, isPlain: (state: string) => boolean): Piece | null {
  const { width, height, length, blocks, palette, contents, stands = [] } = volume;
  const air = palette.map(isAir);
  const plain = palette.map((state) => isPlain(state) && !USED.test(baseName(state)));
  const wallish = palette.map((state, i) => plain[i] || CLEAR_WALL.test(baseName(state)));
  const at = (x: number, y: number, z: number) => blocks[idxXyz(x, y, z, width, length)];
  if (palette.some((state, i) => WORKS.test(baseName(state)) && blocks.includes(i))) return null;

  let floor = 0;
  for (; floor < height - 1; floor++) {
    let [there, laid] = [0, 0];
    for (let z = 0; z < length; z++) for (let x = 0; x < width; x++) {
      there += air[at(x, floor, z)] ? 0 : 1;
      laid += plain[at(x, floor, z)] ? 1 : 0;
    }
    if (there < width * length * 0.95 || laid < width * length * 0.4) break;
  }

  /** Which sides are only the wall it was shown against: north, west, east. */
  const sides: [x: number | null, z: number | null][] = [[null, 0], [0, null], [width - 1, null]];
  const planes = sides.map(([px, pz]) => {
    const cells: number[] = [];
    let top = 0;
    for (let y = floor; y < height; y++) for (let i = 0; i < (px === null ? width : length); i++) {
      const cell = px === null ? at(i, y, pz!) : at(px, y, i);
      cells.push(cell);
      if (!air[cell]) top = cells.length;
    }
    const along = px === null ? width : length;
    const wall = cells.slice(0, Math.ceil(top / along) * along);
    const there = wall.filter((cell) => !air[cell]);
    const counts = new Map<number, number>();
    for (const cell of there) if (plain[cell]) counts.set(cell, (counts.get(cell) ?? 0) + 1);
    const main = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? -1;
    return { main, whole: there.length >= along * 2 && there.length >= wall.length * 0.9 && there.filter((cell) => wallish[cell]).length >= there.length * 0.9 };
  });
  const inPlane = (x: number, z: number) => sides.some(([px, pz], i) => planes[i].whole && (px === null ? z === pz : x === px));
  const inner = new Set<number>();
  for (let y = floor; y < height; y++) for (let z = 0; z < length; z++) for (let x = 0; x < width; x++) if (!inPlane(x, z)) inner.add(at(x, y, z));
  const wall = planes.map(({ whole, main }) => whole && !inner.has(main));
  const shown = (x: number, z: number) => !sides.some(([px, pz], i) => wall[i] && (px === null ? z === pz : x === px));

  const kept: PieceBlock[] = [];
  for (let y = 0; y < height; y++) for (let z = 0; z < length; z++) for (let x = 0; x < width; x++) {
    const from = idxXyz(x, y, z, width, length);
    const kind = blocks[from];
    if (air[kind] || (y < floor && plain[kind])) continue;
    // Deeper than the boards there is no room in a house.
    if (y < floor - 1) return null;
    if (y >= floor && !shown(x, z)) continue;
    kept.push({ x, y: y - floor, z, state: palette[kind], from, contents: contents?.get(from) });
  }
  if (!kept.length && !stands.length) return null;

  const xs = [...kept.map(({ x }) => x), ...stands.map(({ x }) => Math.floor(x))];
  const zs = [...kept.map(({ z }) => z), ...stands.map(({ z }) => Math.floor(z))];
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const lowest = Math.min(...kept.map(({ y }) => y));
  // Without a floor of its own the lowest block says where one is, unless it hangs on a wall.
  const drop = floor || wall[0] ? 0 : Math.max(0, lowest);
  const all = kept.map((block) => ({ ...block, x: block.x - x0, y: block.y - drop, z: block.z - z0 }));
  const [wide, tall, long] = [x1 - x0 + 1, Math.max(0, ...all.map(({ y }) => y)) + 1, z1 - z0 + 1];
  const back = new Set(all.filter(({ y, z }) => z === 0 && y >= 0).map(({ x, y }) => y * wide + x));
  const front = all.filter(({ y, z }) => z === long - 1 && y >= 0).length;
  const fixed = wall[0] && all.some(({ z, state }) => z === 0 && NEEDS_WALL.test(state));
  return {
    width: wide,
    height: tall,
    length: long,
    blocks: all,
    stands: stands.map((stand) => ({ ...stand, x: stand.x - x0, y: stand.y - floor - drop, z: stand.z - z0 })),
    origin: [-x0, -floor - drop, -z0],
    stampSize: [width, length],
    backed: wall[0] || (long > 1 && tall > 1 && back.size >= wide * tall * 0.7 && back.size > front),
    fixed,
    hangs: !floor && !wall[0] && all.some(({ y, state }) => y === 0 && state.includes("hanging=true")),
    uses: usesOf({ width: wide, length: long, blocks: all }, isPlain),
  };
}

export function turnPiece(piece: Piece, turns: number): Piece {
  let { width, length, blocks, stands } = piece;
  stands = stands.map((stand) => turnStand(stand, width, length, turns));
  blocks = blocks.map((block) => ({ ...block, state: turnState(block.state, turns) }));
  for (let i = 0; i < (turns & 3); i++) {
    const deep = length;
    blocks = blocks.map((block) => {
      const [x, z] = turnedPlace(block.x, block.z, deep);
      return { ...block, x, z };
    });
    [width, length] = [length, width];
  }
  return { ...piece, width, length, blocks, stands };
}

/** The house with its furniture: the same object when there is none. */
export function furnish(volume: SchematicVolume, pieces: { at: Placed; piece: Piece }[]): SchematicVolume {
  if (!pieces.length) return volume;
  const { width, height, length } = volume;
  const blocks = volume.blocks.slice();
  const palette = volume.palette.slice();
  const known = new Map(palette.map((state, i) => [state, i]));
  const contents = new Map(volume.contents);
  const stands = [...(volume.stands ?? [])];
  for (const { at, piece } of pieces) {
    for (const block of piece.blocks) {
      const [x, y, z] = [at.x + block.x, at.y + block.y, at.z + block.z];
      if (x < 0 || y < 0 || z < 0 || x >= width || y >= height || z >= length) continue;
      const cell = idxXyz(x, y, z, width, length);
      if (!known.has(block.state)) known.set(block.state, palette.push(block.state) - 1);
      blocks[cell] = known.get(block.state)!;
      contents.delete(cell);
      if (block.contents) contents.set(cell, block.contents);
    }
    stands.push(...piece.stands.map((stand) => ({ ...stand, x: stand.x + at.x, y: stand.y + at.y, z: stand.z + at.z })));
  }
  return { ...volume, blocks, palette, contents, stands };
}

/** The columns a piece has something in, by z * width + x of the house. */
export function columnsOf(piece: Piece, x: number, z: number, width: number, below = Infinity, counts: (block: { y: number; state: string }) => boolean = () => true): number[] {
  const columns = new Set<number>();
  for (const block of piece.blocks) if (block.y < below && counts(block)) columns.add((z + block.z) * width + x + block.x);
  for (const stand of piece.stands) if (stand.y < below) columns.add((z + Math.floor(stand.z)) * width + x + Math.floor(stand.x));
  return [...columns];
}

/** A floor whose furniture leaves less of it open. */
export function furnishedPlan(plan: FloorPlan, pieces: { at: Placed; piece: Piece }[], width: number): FloorPlan {
  const here = pieces.filter(({ at }) => at.y < plan.top && at.y + 1 >= plan.base);
  if (!here.length) return plan;
  const level = plan.level.slice();
  // One walks under what hangs higher than two blocks, over a rug, and on what is sunk in the floor.
  const inTheWay = ({ y, state }: { y: number; state: string }) => y >= 0 && !PASSABLE.test(baseName(state));
  for (const { at, piece } of here) for (const column of columnsOf(piece, at.x, at.z, width, plan.base + 2 - at.y, inTheWay)) level[column] = 0;
  return { ...plan, level, spaces: spacesIn(level, width) };
}

/** What a piece is to be put into: the house with all the other furniture, and the room by its places. */
export type Setting = { plan: FloorPlan; volume: SchematicVolume; room: { cells: number[]; doorsteps: number[] }; isFull: (state: string) => boolean };

/** Where a piece would stand. `problem` keeps it out, `warning` does not. */
export type Fit = { y: number; problem: string; warning: string };

type Steps = [x: number, z: number][];
const footprints = new WeakMap<Piece, { all: Steps; low: Steps; walked: Steps }>();

/** A piece's columns from its corner: all of them, those with something on the floor, and those one would walk into. */
function standsOn(piece: Piece): { all: Steps; low: Steps; walked: Steps } {
  let found = footprints.get(piece);
  if (!found) {
    const steps = (below?: number) => columnsOf(piece, 0, 0, piece.width, below).map((column): [number, number] => [column % piece.width, Math.floor(column / piece.width)]);
    footprints.set(piece, (found = { all: steps(), low: steps(1), walked: steps(2) }));
  }
  return found;
}

/** Prepared once for a room, as every spot in it is tried. */
export function fitter({ plan, volume, room, isFull }: Setting): (piece: Piece, x: number, z: number) => Fit {
  const { width, height, length, blocks, palette } = volume;
  const mine = new Uint8Array(width * length);
  for (const cell of room.cells) mine[cell] = 1;
  const steps = new Uint8Array(width * length);
  for (const cell of room.doorsteps) steps[cell] = 1;
  const air = palette.map(isAir);
  // Furniture takes the place of a carpet.
  const free = palette.map((state, i) => air[i] || baseName(state).endsWith("_carpet"));
  const full = palette.map(isFull);
  const stood = (volume.stands ?? []).map((stand) => idxXyz(Math.floor(stand.x), Math.floor(stand.y), Math.floor(stand.z), width, length));
  const taken = new Set(stood);
  return (piece, x, z) => {
    const no = (problem: string): Fit => ({ y: plan.base, problem, warning: "" });
    if (x < 0 || z < 0 || x + piece.width > width || z + piece.length > length) return no("Outside the room");
    const { all, low: lowest, walked } = standsOn(piece);
    const corner = z * width + x;
    if (all.some(([dx, dz]) => !mine[corner + dz * width + dx])) return no("Does not fit between the walls");
    const low = lowest.map(([dx, dz]) => plan.level[corner + dz * width + dx]);
    let y = low.find(Boolean) ?? plan.base;
    if (piece.hangs) {
      const tops = piece.blocks.filter((block) => block.y === piece.height - 1).map((block) => plan.ceiling[(z + block.z) * width + x + block.x]);
      if (tops.some((top) => top !== tops[0])) return no("The ceiling is not level here");
      y = tops[0] - piece.height;
      if (y < plan.base + 1) return no("Too tall for this room");
    } else if (low.some((level) => level !== y)) return no(low.some((level) => !level) ? "Something is in the way" : "The floor is not level here");
    for (const block of piece.blocks) {
      const [bx, by, bz] = [x + block.x, y + block.y, z + block.z];
      if (by < 0 || by >= height || by >= plan.ceiling[bz * width + bx]) return no("Too tall for this spot");
      const cell = idxXyz(bx, by, bz, width, length);
      if (block.y < 0 ? !full[blocks[cell]] : !free[blocks[cell]] || taken.has(cell)) return no(by < y + 2 || piece.hangs ? "Something is in the way" : "Something hanging here is in the way");
    }
    if (!piece.hangs && walked.some(([dx, dz]) => steps[corner + dz * width + dx])) return { y, problem: "", warning: "This is in front of a door or an open way" };
    if (piece.fixed && !isBacked(piece, x, y, z)) return { y, problem: "", warning: "Some of this hangs on a wall, so put its back against one" };
    return { y, problem: "", warning: "" };
  };

  /** Whether there is a full block behind all that needs one. */
  function isBacked(piece: Piece, x: number, y: number, z: number): boolean {
    return piece.blocks.every((block) => {
      if (!NEEDS_WALL.test(block.state)) return true;
      const facing = /facing=(\w+)/.exec(block.state)?.[1] ?? "";
      const [dx, dz] = ({ south: [0, -1], north: [0, 1], east: [-1, 0], west: [1, 0] } as Record<string, [number, number]>)[facing] ?? [0, 0];
      // On another block of the piece it holds anyway.
      if (piece.blocks.some((other) => other.x === block.x + dx && other.y === block.y && other.z === block.z + dz)) return true;
      const [bx, bz] = [x + block.x + dx, z + block.z + dz];
      return bx >= 0 && bz >= 0 && bx < width && bz < length && !air[blocks[idxXyz(bx, y + block.y, bz, width, length)]];
    });
  }
}

/** Which way a piece's back looks after so many turns. */
const BACKS: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]];

/** How much of a piece's back is against something: 0 to 1. */
export function backing(piece: Piece, turn: number, x: number, z: number, room: Uint8Array, width: number): number {
  const [dx, dz] = BACKS[turn & 3];
  const row: number[] = [];
  for (let i = 0; i < (dx ? piece.length : piece.width); i++) {
    const [bx, bz] = dx ? [dx > 0 ? x + piece.width : x - 1, z + i] : [x + i, dz > 0 ? z + piece.length : z - 1];
    row.push(bx < 0 || bz < 0 || bx >= width || bz * width >= room.length || !room[bz * width + bx] ? 1 : 0);
  }
  return row.reduce((sum, each) => sum + each, 0) / row.length;
}

export type Spot = Fit & { x: number; z: number; turn: number };

/** Prefers a back against a wall over being this many blocks nearer to the pointer. */
const BACK_WORTH = 1.5;
const WARNING_COSTS = 2;
const TURNING_COSTS = 0.3;
/** Problems by how much they say, the most last. */
const TELLING = ["Outside", "Does not fit", "Something", "The floor", "The ceiling", "Too tall"];

/** What to say of a spot that fits, by its `fitter` and by `roomRules`: a door in the way first, a wall to hang on last. */
export const worstOf = (warning: string, spoils: string): string => (/door/.test(warning) ? warning : spoils || warning);

/** The best way to put a piece at a place, or with a problem when there is none. The place is always under the piece. */
export function bestSpot(fit: ReturnType<typeof fitter>, piece: Piece, place: number, turns: number[], now: number, room: Uint8Array, width: number, rules: (piece: Piece, x: number, y: number, z: number) => string = () => ""): Spot {
  const [px, pz] = [place % width, Math.floor(place / width)];
  let best: Spot | null = null;
  let most = -Infinity;
  /** The nearest try that says most about why: a piece that is inside the room but too tall, not one half in a wall. */
  let nearly: { spot: Spot; telling: number; far: number } | null = null;
  for (const turn of turns) {
    const turned = turnPiece(piece, turn);
    for (let x = px - turned.width + 1; x <= px; x++) for (let z = pz - turned.length + 1; z <= pz; z++) {
      const found = fit(turned, x, z);
      const far = Math.hypot(x + turned.width / 2 - px - 0.5, z + turned.length / 2 - pz - 0.5) + (turn === now ? 0 : TURNING_COSTS);
      if (found.problem) {
        const telling = TELLING.findIndex((each) => found.problem.startsWith(each));
        if (!nearly || telling > nearly.telling || (telling === nearly.telling && far < nearly.far)) nearly = { spot: { ...found, x, z, turn }, telling, far };
        continue;
      }
      found.warning = worstOf(found.warning, rules(turned, x, found.y, z));
      const score = (piece.backed ? BACK_WORTH * backing(turned, turn, x, z, room, width) : 0) - far - (found.warning ? WARNING_COSTS : 0);
      if (score > most) [best, most] = [{ ...found, x, z, turn }, score];
    }
  }
  return best ?? nearly!.spot;
}

/** Whether a piece can stand anywhere in a room. */
export function fitsSomewhere(fit: ReturnType<typeof fitter>, piece: Piece | null, cells: number[], width: number): boolean {
  if (!piece) return false;
  const xs = cells.map((cell) => cell % width);
  const zs = cells.map((cell) => Math.floor(cell / width));
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  return [0, 1, 2, 3].some((turn) => {
    const turned = turnPiece(piece, turn);
    for (let x = x0; x + turned.width <= x1 + 1; x++) for (let z = z0; z + turned.length <= z1 + 1; z++) if (!fit(turned, x, z).problem) return true;
    return false;
  });
}

/** Items a piece is made of. */
export function pieceItems(pieces: Piece[]): Map<string, number> {
  const items = new Map<string, number>();
  const add = (id: string, count: number) => count && items.set(id, (items.get(id) ?? 0) + count);
  for (const { blocks, stands } of pieces) {
    for (const { state } of blocks) if (!/^minecraft:(water|light|lava|fire)\b/.test(state)) add(itemIdFromState(state), itemsFor(state));
    for (const stand of stands) for (const id of standItems(stand)) add(id, 1);
  }
  return items;
}

/** Items of the house that furniture took the place of: carpets. */
export function coveredItems({ blocks, palette, width, length }: SchematicVolume, pieces: { at: Placed; piece: Piece }[]): Map<string, number> {
  const items = new Map<string, number>();
  for (const { at, piece } of pieces) for (const { x, y, z } of piece.blocks) {
    const state = palette[blocks[idxXyz(at.x + x, at.y + y, at.z + z, width, length)]] ?? "";
    if (baseName(state).endsWith("_carpet")) items.set(itemIdFromState(state), (items.get(itemIdFromState(state)) ?? 0) + 1);
  }
  return items;
}

const KEY = "stamp-book:furniture";

const isPlaced = (value: unknown): value is Placed => {
  const { stamp, x, y, z, turn, idea } = (value ?? {}) as Partial<Placed>;
  return typeof stamp === "string" && ["string", "undefined"].includes(typeof idea) && [x, y, z, turn].every(Number.isInteger);
};

/** What was put in each house, by its stamp, as kept in the browser. */
export function readFurniture(storage: Pick<Storage, "getItem"> = localStorage): Map<string, Placed[]> {
  try {
    const raw = JSON.parse(storage.getItem(KEY) || "{}") as Record<string, unknown>;
    return new Map(Object.entries(raw).flatMap(([id, list]) => (Array.isArray(list) ? [[id, list.filter(isPlaced)] as const] : [])));
  } catch {
    return new Map();
  }
}

export function writeFurniture(all: Map<string, Placed[]>, storage: Pick<Storage, "setItem"> = localStorage): void {
  try {
    storage.setItem(KEY, JSON.stringify(Object.fromEntries([...all].filter(([, list]) => list.length))));
  } catch {
    /* holds for this visit */
  }
}
