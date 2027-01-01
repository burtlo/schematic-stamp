/** Whether a room still works for someone living in it once a piece is put in: beds, things to open, and ways through. */
import { baseName, idxXyz } from "../schem/meshBuild";
import type { SchematicVolume } from "../schem/parseSchem";
import { PASSABLE, SIDES, type FloorPlan } from "./floors";
import type { Piece } from "./furniture";

type Kind = "bed" | "lid" | "use";
/** Something to use, by its place in the house. */
type Use = { x: number; y: number; z: number; kind: Kind; name: string };

/** What someone walking there meets. Places are z * width + x. */
type Ground = {
  width: number;
  length: number;
  /** The layer one's feet are in at a place, 0 where one cannot stand. */
  level: (place: number) => number;
  /** Nothing to bump into. */
  free: (x: number, y: number, z: number) => boolean;
  /** A full block, which hides what is behind it. */
  full: (x: number, y: number, z: number) => boolean;
};

const LID = /^(trapped_|ender_)?chest$|^(\w+_)?copper_chest$/;
const USE = /^(barrel|crafting_table|furnace|blast_furnace|smoker|(\w+_)?shulker_box|brewing_stand|enchanting_table|(chipped_|damaged_)?anvil|loom|cartography_table|smithing_table|stonecutter|grindstone|lectern|ladder)$/;
/** How far one may stand from something to use it, in blocks across the floor. */
const REACH = 2.3;
const EYES = 1.62;
/** Standing up on a bed takes this many empty blocks over it. */
const OVER_BED = 2;
/** A smaller part of the room behind a piece is only a corner. */
const LEAST_POCKET = 4;

function useOf(state: string): Pick<Use, "kind" | "name"> | null {
  const name = baseName(state).replace(/^\w+:/, "");
  if (/_bed$/.test(name)) return { kind: "bed", name: "bed" };
  const kind = LID.test(name) ? "lid" : USE.test(name) ? "use" : null;
  return kind && { kind, name: /shulker_box$/.test(name) ? "shulker box" : /chest$/.test(name) ? "chest" : name.replace(/^(chipped|damaged)_/, "").replace(/_/g, " ") };
}

/** Whether someone at a place can see and touch what is there. */
function canReach(ground: Ground, { x, y, z }: Use, place: number): boolean {
  const [px, pz] = [place % ground.width, Math.floor(place / ground.width)];
  const feet = ground.level(place);
  if (!feet || Math.hypot(px - x, pz - z) > REACH || y < feet - 2 || y > feet + 3) return false;
  const from = [px + 0.5, feet + EYES, pz + 0.5];
  const way = [x + 0.5 - from[0], y + 0.5 - from[1], z + 0.5 - from[2]];
  const steps = Math.ceil(Math.hypot(...way) * 8);
  for (let i = 1; i < steps; i++) {
    const [cx, cy, cz] = from.map((v, axis) => Math.floor(v + (way[axis] * i) / steps));
    if (cx === x && cy === y && cz === z) return true;
    if (ground.full(cx, cy, cz)) return false;
  }
  return true;
}

/** What is wrong with something to use, or nothing. `walked` marks the places one can get to. */
function troubleWith(ground: Ground, use: Use, walked: ArrayLike<number>): string {
  const { x, y, z, kind, name } = use;
  if (kind === "bed") for (let up = 1; up <= OVER_BED; up++) if (!ground.free(x, y + up, z)) return "There is no room to stand up over the bed";
  if (kind === "lid" && ground.full(x, y + 1, z)) return "The chest cannot open with a block on top";
  const far = Math.floor(REACH);
  for (let dz = -far; dz <= far; dz++) for (let dx = -far; dx <= far; dx++) {
    const [px, pz] = [x + dx, z + dz];
    if (px < 0 || pz < 0 || px >= ground.width || pz >= ground.length) continue;
    const place = pz * ground.width + px;
    if (walked[place] && canReach(ground, use, place)) return "";
  }
  return `There is no way to reach the ${name}`;
}

/**
 * The blocks of a piece to use, by their number in it: those that work when it stands alone on an open floor. What a
 * piece is made with on purpose, like a box under a table, is no fault of where it stands.
 */
export function usesOf({ width, length, blocks }: Pick<Piece, "width" | "length" | "blocks">, isFull: (state: string) => boolean): number[] {
  const edge = Math.ceil(REACH);
  const [wide, long] = [width + 2 * edge, length + 2 * edge];
  const at = new Map(blocks.map((block) => [`${block.x + edge} ${block.y} ${block.z + edge}`, block.state]));
  const stateAt = (x: number, y: number, z: number) => at.get(`${x} ${y - 1} ${z}`);
  const free = (x: number, y: number, z: number) => PASSABLE.test(baseName(stateAt(x, y, z) ?? "minecraft:air"));
  const ground: Ground = {
    width: wide,
    length: long,
    level: (place) => (free(place % wide, 1, Math.floor(place / wide)) && free(place % wide, 2, Math.floor(place / wide)) ? 1 : 0),
    free,
    full: (x, y, z) => isFull(stateAt(x, y, z) ?? "minecraft:air"),
  };
  const everywhere = new Uint8Array(wide * long).fill(1);
  return blocks.flatMap((block, i) => {
    const use = useOf(block.state);
    return use && !troubleWith(ground, { ...use, x: block.x + edge, y: block.y + 1, z: block.z + edge }, everywhere) ? [i] : [];
  });
}

export type Lived = { plan: FloorPlan; volume: SchematicVolume; room: { cells: number[]; doorsteps: number[] }; isFull: (state: string) => boolean };
/** A piece that stands in the house already, or is about to. */
type Standing = { at: { x: number; y: number; z: number }; piece: Piece };

const usesAt = ({ at, piece }: Standing): Use[] =>
  piece.uses.map((i) => ({ ...useOf(piece.blocks[i].state)!, x: at.x + piece.blocks[i].x, y: at.y + piece.blocks[i].y, z: at.z + piece.blocks[i].z }));

/**
 * Prepared once for a room with the furniture in it (`plan` and `volume` have `others` in them already): says what a
 * further piece would spoil, or nothing. What did not work before is not held against it.
 */
export function roomRules({ plan, volume, room, isFull }: Lived, others: Standing[]): (piece: Piece, x: number, y: number, z: number) => string {
  const { width, height, length, blocks, palette } = volume;
  const open = palette.map((state) => PASSABLE.test(baseName(state)));
  const whole = palette.map(isFull);
  const inside = (x: number, y: number, z: number) => x >= 0 && y >= 0 && z >= 0 && x < width && y < height && z < length;
  const mine = new Uint8Array(width * length);
  for (const cell of room.cells) mine[cell] = 1;
  const before: Ground = {
    width,
    length,
    level: (place) => (mine[place] ? plan.level[place] : 0),
    free: (x, y, z) => !inside(x, y, z) || open[blocks[idxXyz(x, y, z, width, length)]],
    full: (x, y, z) => inside(x, y, z) && whole[blocks[idxXyz(x, y, z, width, length)]],
  };

  /** Number the parts of the room one can walk about in, from 1. */
  function partsOf(ground: Ground): { part: Uint16Array; sizes: number[] } {
    const part = new Uint16Array(width * length);
    const sizes = [0];
    for (const start of room.cells) {
      if (part[start] || !ground.level(start)) continue;
      const queue = [start];
      part[start] = sizes.length;
      for (const cell of queue) for (const [dx, dz] of SIDES) {
        const next = cell + dx + dz * width;
        if ((cell % width) + dx < 0 || (cell % width) + dx >= width || next < 0 || next >= part.length || part[next]) continue;
        const up = ground.level(next);
        if (!up || Math.abs(up - ground.level(cell)) > 1) continue;
        part[next] = sizes.length;
        queue.push(next);
      }
      sizes.push(queue.length);
    }
    return { part, sizes };
  }

  const own = new Set<number>();
  for (const other of others) for (const block of other.piece.blocks) own.add(idxXyz(other.at.x + block.x, other.at.y + block.y, other.at.z + block.z, width, length));
  const fixtures: Use[] = [];
  for (const cell of room.cells) for (let y = plan.base; y < Math.min(plan.ceiling[cell], height); y++) {
    const [x, z] = [cell % width, Math.floor(cell / width)];
    const at = idxXyz(x, y, z, width, length);
    const use = own.has(at) ? null : useOf(palette[blocks[at]]);
    if (use) fixtures.push({ ...use, x, y, z });
  }
  const ladders = fixtures.filter(({ name, y }) => name === "ladder" && y === plan.base).map(({ x, z }) => z * width + x);

  /** Where one comes in, and which places one can get to from there. */
  function walk(ground: Ground): { part: Uint16Array; walked: Uint8Array } {
    const { part, sizes } = partsOf(ground);
    const from = new Set([...room.doorsteps, ...ladders].map((cell) => part[cell]).filter(Boolean));
    if (!from.size && sizes.length > 1) from.add(sizes.indexOf(Math.max(...sizes)));
    return { part, walked: Uint8Array.from(part, (each) => (from.has(each) ? 1 : 0)) };
  }

  const was = walk(before);
  const ways = [...room.doorsteps, ...ladders].filter((cell) => was.part[cell]);
  const working = [...fixtures, ...others.flatMap(usesAt)].filter((use) => !troubleWith(before, use, was.walked));

  return (piece, x, y, z) => {
    const put = new Map<number, string>();
    const shut = new Set<number>();
    const under = new Set<number>();
    for (const block of piece.blocks) {
      const [bx, by, bz] = [x + block.x, y + block.y, z + block.z];
      if (!inside(bx, by, bz)) continue;
      put.set(idxXyz(bx, by, bz, width, length), block.state);
      const cell = bz * width + bx;
      under.add(cell);
      const feet = before.level(cell);
      if (feet && by >= feet && by < feet + 2 && !PASSABLE.test(baseName(block.state))) shut.add(cell);
    }
    for (const stand of piece.stands) shut.add((z + Math.floor(stand.z)) * width + x + Math.floor(stand.x));
    const stateAt = (cx: number, cy: number, cz: number) => (inside(cx, cy, cz) ? put.get(idxXyz(cx, cy, cz, width, length)) : undefined);
    const after: Ground = {
      ...before,
      level: (place) => (shut.has(place) ? 0 : before.level(place)),
      free: (cx, cy, cz) => {
        const state = stateAt(cx, cy, cz);
        return state === undefined ? before.free(cx, cy, cz) : PASSABLE.test(baseName(state));
      },
      full: (cx, cy, cz) => {
        const state = stateAt(cx, cy, cz);
        return state === undefined ? before.full(cx, cy, cz) : isFull(state);
      },
    };
    const { part, walked } = walk(after);

    const led = new Map<number, number>();
    for (const way of ways) {
      if (!part[way]) continue;
      const to = led.get(was.part[way]);
      if (to !== undefined && to !== part[way]) return "This blocks the way through the room";
      led.set(was.part[way], part[way]);
    }
    for (const use of usesAt({ at: { x, y, z }, piece })) {
      const trouble = troubleWith(after, use, walked);
      if (trouble) return trouble;
    }
    const touches = [...under].some((cell) => walked[cell] || SIDES.some(([dx, dz]) => walked[cell + dx + dz * width]));
    if (!piece.hangs && !touches) return "There is no way to walk up to this";
    for (const use of working) {
      const trouble = troubleWith(after, use, walked);
      if (trouble) return trouble;
    }
    let lost = 0;
    for (const cell of room.cells) if (was.walked[cell] && !walked[cell] && !shut.has(cell)) lost++;
    return lost >= LEAST_POCKET ? "This closes off part of the room" : "";
  };
}
