/** The rooms on a floor: which places are whose, what each offers, and the names given to them. */
import { baseName, idxXyz } from "../schem/meshBuild";
import type { SchematicVolume } from "../schem/parseSchem";
import { itemsFor } from "./blockSwap";
import { DOOR, PASSABLE, SIDES, type FloorPlan } from "./floors";

export type RoomFacts = {
  /** Places in it, by z * width + x. */
  cells: number[];
  /** Its sides, the short one first; a room with corners cut out is as large as the rectangle round it. */
  wide: number;
  long: number;
  /** Whether it fills that rectangle. */
  square: boolean;
  /** Places to stand with nothing on them. */
  open: number;
  /** Blocks of air over the floor in most places, and where it is lowest. */
  headroom: number;
  lowest: number;
  /** Doors and open ways, to outside or another room. */
  ways: number;
  windows: number;
  /** Places in it right before a door or an open way. */
  doorsteps: number[];
  /** What stands or hangs in it, by palette entry, in items. */
  holds: Map<number, number>;
};

/** Full blocks that are something to use, not part of the building. */
export const USED = /(crafting_table|furnace|smoker|barrel|bookshelf|loom|cartography_table|fletching_table|smithing_table|jukebox|note_block|shulker_box|beehive|bee_nest|dispenser|dropper|crafter|observer|target|tnt|lodestone|respawn_anchor|melon|pumpkin|hay_block)$/;

/** Places joined by walking from one to the next, the most first. */
function joined(marks: ArrayLike<number>, width: number): number[][] {
  const seen = new Uint8Array(marks.length);
  const found: number[][] = [];
  for (let start = 0; start < marks.length; start++) {
    if (!marks[start] || seen[start]) continue;
    const cells = [start];
    seen[start] = 1;
    for (const cell of cells) for (const next of beside(cell, width, marks.length)) {
      if (!marks[next] || seen[next]) continue;
      seen[next] = 1;
      cells.push(next);
    }
    found.push(cells);
  }
  return found.sort((a, b) => b.length - a.length);
}

function beside(cell: number, width: number, area: number): number[] {
  const x = cell % width;
  return SIDES.flatMap(([dx, dz]) => (x + dx < 0 || x + dx >= width || cell + dz * width < 0 || cell + dz * width >= area ? [] : [cell + dx + dz * width]));
}

/** An opening between two rooms is this wide and this deep at most. */
const WIDEST_GAP = 2;
const DEEPEST_GAP = 2;
/** The least a part of a room counts for to be one of its own, in blocks. */
const LEAST_PART = 6;
/** How much of a room has a floor at least; the rest can be a stairwell. */
const LEAST_FLOOR = 2 / 3;
/** Or places to stand round a larger hole, like a gallery or an attic. */
const LEAST_GALLERY = 12;

/** Places in the openings between posts or the ends of walls. */
function gapsIn(marks: Uint8Array, width: number): Uint8Array {
  const area = marks.length;
  const length = area / width;
  const gaps = new Uint8Array(area);
  for (const across of [true, false]) {
    const [lines, size] = across ? [length, width] : [width, length];
    const at = (line: number, i: number) => (across ? line * width + i : i * width + line);
    const narrow = new Uint8Array(area);
    for (let line = 0; line < lines; line++) for (let i = 0; i < size; i++) {
      if (!marks[at(line, i)]) continue;
      let end = i;
      while (end + 1 < size && marks[at(line, end + 1)]) end++;
      if (end - i < WIDEST_GAP) for (let n = i; n <= end; n++) narrow[at(line, n)] = 1;
      i = end;
    }
    // One that goes on is a passage or an alcove, which stays with its room.
    for (let i = 0; i < size; i++) for (let line = 0; line < lines; line++) {
      let end = line;
      while (end < lines && narrow[at(end, i)]) end++;
      if (end - line <= DEEPEST_GAP) for (let n = line; n < end; n++) gaps[at(n, i)] = 1;
      line = end;
    }
  }
  return gaps;
}

/** Part a room where one goes through a narrow opening from one part to the next. */
function parted(cells: number[], width: number, area: number): number[][] {
  const marks = new Uint8Array(area);
  for (const cell of cells) marks[cell] = 1;
  const gaps = gapsIn(marks, width);
  const left = marks.map((mark, cell) => (mark && !gaps[cell] ? 1 : 0));
  const has = (cell: number) => left[cell] === 1;
  // A part has room to stand two by two.
  const parts = joined(left, width).filter((part) => part.length >= LEAST_PART && part.some((cell) => (cell + 1) % width && has(cell + 1) && has(cell + width) && has(cell + width + 1)));
  if (parts.length < 2) return [cells];
  // The openings and corners go to the part they are nearest to.
  const seen = new Uint8Array(area);
  for (const part of parts) for (const cell of part) seen[cell] = 1;
  for (let edge = parts.map((part) => part.slice()); edge.some((each) => each.length); ) {
    edge = edge.map((each, i) => each.flatMap((cell) => beside(cell, width, area).filter((next) => {
      if (!marks[next] || seen[next]) return false;
      seen[next] = 1;
      parts[i].push(next);
      return true;
    })));
  }
  return parts;
}

/**
 * Measure the rooms of a floor, the largest first. `isFull` says which palette entries are plain full blocks. `bare` is
 * the floor before it was furnished: that decides what is a room.
 */
export function measureRooms(plan: FloorPlan, volume: Pick<SchematicVolume, "width" | "height" | "length" | "blocks" | "palette">, isFull: (state: string) => boolean, bare: Uint16Array = plan.level): RoomFacts[] {
  const { width, height, length, blocks, palette } = volume;
  const { base, top, room, level, ceiling, openings } = plan;
  const names = palette.map(baseName);
  const passable = names.map((name) => PASSABLE.test(name));
  const door = names.map((name) => DOOR.test(name));
  const kept = palette.map((state, i) => !names[i].endsWith("air") && !names[i].endsWith(":light") && (USED.test(names[i]) || !isFull(state)));
  const kind = (cell: number, y: number) => blocks[idxXyz(cell % width, y, Math.floor(cell / width), width, length)];
  /** A door, or a gap one can walk through with something over it. */
  const way = (cell: number) => {
    if (room[cell] || base + 1 >= height) return false;
    if (door[kind(cell, base)]) return true;
    if (!passable[kind(cell, base)] || !passable[kind(cell, base + 1)]) return false;
    for (let y = base + 2; y <= Math.min(top, height - 1); y++) if (!passable[kind(cell, y)]) return true;
    return false;
  };
  const air = names.map((name) => name.endsWith("air"));
  const floored = (cell: number) => bare[cell] || (base > 0 && !air[kind(cell, base - 1)]);
  // Where the floor below shows through, like over a hall or between two buildings, is no room.
  const all = joined(room, width).flatMap((cells) => parted(cells, width, room.length)).filter((cells) => cells.filter(floored).length >= cells.length * LEAST_FLOOR || cells.filter((cell) => bare[cell]).length >= LEAST_GALLERY).sort((a, b) => b.length - a.length);
  return all.map((cells): RoomFacts => {
    const xs = cells.map((cell) => cell % width);
    const zs = cells.map((cell) => Math.floor(cell / width));
    const sides = [Math.max(...xs) - Math.min(...xs) + 1, Math.max(...zs) - Math.min(...zs) + 1].sort((a, b) => a - b);
    const own = new Set(cells);
    const free = cells.filter((cell) => level[cell]);
    const over = new Map<number, number>();
    for (const cell of free) over.set(ceiling[cell] - level[cell], (over.get(ceiling[cell] - level[cell]) ?? 0) + 1);
    const ways = new Uint8Array(room.length);
    const doorsteps = new Set<number>();
    for (const cell of cells) for (const next of beside(cell, width, room.length)) if (way(next) || (room[next] && !own.has(next))) {
      ways[next] = 1;
      doorsteps.add(cell);
    }
    const holds = new Map<number, number>();
    for (const cell of cells) for (let y = level[cell] || base; y < Math.min(ceiling[cell], height); y++) {
      const what = kind(cell, y);
      const count = kept[what] ? itemsFor(palette[what]) : 0;
      if (count) holds.set(what, (holds.get(what) ?? 0) + count);
    }
    return {
      cells,
      wide: sides[0],
      long: sides[1],
      square: cells.length === sides[0] * sides[1],
      open: free.length,
      headroom: [...over].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 0,
      lowest: Math.min(...over.keys(), Infinity),
      ways: joined(ways, width).length,
      doorsteps: [...doorsteps],
      windows: openings.filter(({ kind: what, along, across, out, from }) => what === "window" && own.has(along === "x" ? (across - out) * width + from : from * width + across - out)).length,
      holds,
    };
  });
}

/** Which room each place belongs to: its number, or -1. */
export function roomOwners(rooms: Pick<RoomFacts, "cells">[], area: number): Int16Array {
  const owners = new Int16Array(area).fill(-1);
  rooms.forEach(({ cells }, i) => cells.forEach((cell) => (owners[cell] = i)));
  return owners;
}

/** A name belongs to a place in the house, so it stays with the room when the others change. */
export type RoomName = { base: number; x: number; z: number; name: string };

const NAMES_KEY = "stamp-book:rooms";
/** A floor moved by hand by one layer still has its rooms. */
const SAME_FLOOR = 1;

export function readRoomNames(storage: Pick<Storage, "getItem"> = localStorage): Record<string, RoomName[]> {
  try {
    const raw = JSON.parse(storage.getItem(NAMES_KEY) || "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

export function writeRoomNames(all: Record<string, RoomName[]>, storage: Pick<Storage, "setItem"> = localStorage): void {
  try {
    storage.setItem(NAMES_KEY, JSON.stringify(all));
  } catch {
    /* holds for this visit */
  }
}

const isIn = (cells: number[], width: number, base: number) => (given: RoomName) => Math.abs(given.base - base) <= SAME_FLOOR && cells.includes(given.z * width + given.x);

/** The name given to each room, or "Room 1" and so on. */
export function roomNames(rooms: Pick<RoomFacts, "cells">[], given: RoomName[], base: number, width: number): string[] {
  return rooms.map(({ cells }, i) => given.find(isIn(cells, width, base))?.name ?? `Room ${i + 1}`);
}

/** The names of a house after one room got another; an empty one takes the name away. */
export function nameRoom(given: RoomName[], { cells }: Pick<RoomFacts, "cells">, name: string, base: number, width: number): RoomName[] {
  const inRoom = isIn(cells, width, base);
  const others = given.filter((each) => !inRoom(each));
  if (!name.trim()) return others;
  // The place nearest the middle, which is the last to end up in another room.
  const mean = (of: (cell: number) => number) => cells.reduce((sum, cell) => sum + of(cell), 0) / cells.length;
  const [mx, mz] = [mean((cell) => cell % width), mean((cell) => Math.floor(cell / width))];
  const far = (cell: number) => (cell % width - mx) ** 2 + (Math.floor(cell / width) - mz) ** 2;
  const middle = cells.reduce((best, cell) => (far(cell) < far(best) ? cell : best));
  return [...others, { base, x: middle % width, z: Math.floor(middle / width), name: name.trim() }];
}
