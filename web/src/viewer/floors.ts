/**
 * What is inside a build, read from its blocks alone: the floors one can stand on, and on each the rooms, the walls round
 * them, and the windows and doors in those walls. Nothing says so in a schematic, so this goes by how houses are built:
 * a floor is a level with many places to stand that have a roof above and walls all round.
 */
import { baseName, idxXyz } from "../schem/meshBuild";
import type { SchematicVolume } from "../schem/parseSchem";

export type Floor = {
  /** The layer one stands in: the first above the floor itself. */
  base: number;
  name: string;
};

/** The four sides a wall can be seen from, as steps in x and z. */
export const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

/** The corners between them, as the two sides that meet there. */
export const CORNERS = [[0, 2], [0, 3], [1, 2], [1, 3]] as const;

export type Opening = {
  kind: "window" | "door";
  /** Along x or z: the way the wall runs. */
  along: "x" | "z";
  /** The wall's own line across that, and which side of it is outside: 1 is towards higher numbers. */
  across: number;
  out: 1 | -1;
  /** First and last block along the wall, and lowest and highest layer. */
  from: number;
  to: number;
  low: number;
  high: number;
};

export type Room = { cells: number; x: number; z: number; width: number; length: number };

/** A clear stretch of floor, all at one height: what fits in it can be read off its sides. */
export type Space = { x: number; z: number; width: number; length: number };

export type FloorPlan = {
  base: number;
  /** The first layer taken off to look in. */
  top: number;
  /** By z * width + x. */
  room: Uint8Array;
  wall: Uint8Array;
  outside: Uint8Array;
  /** In a room, the first layer of its ceiling where that is lower than `top`. */
  ceiling: Uint16Array;
  /** Whether what stands in a column hides a room from someone looking from each side: bit n is SIDES[n], bit 4 + n the corner CORNERS[n]. */
  hides: Uint8Array;
  /** In a room, the layer one stands in, which is higher where the floor is raised; 0 on stairs, furniture and over holes. */
  level: Uint16Array;
  /** The last layer to keep of a wall that makes way: a little above the floor beside it, however high that is. */
  stump: Uint16Array;
  /** Beside the rooms, the first layer of eaves and the like, with nothing right under them, or 0. */
  eaves: Uint16Array;
  openings: Opening[];
  rooms: Room[];
  /** All the clear floor, cut into rectangles: the roomiest first. */
  spaces: Space[];
};

/** How much a space is good for: furniture fits a square better than a strip of the same size. */
function roominess(wide: number, long: number): number {
  const [short, other] = wide < long ? [wide, long] : [long, wide];
  // Past three times its width a strip is no better to furnish; its size only settles a draw.
  return short * Math.min(other, 3 * short) * Math.min(short, 3) + (wide * long) / 1000;
}

/** The roomiest clear rectangles, each taken out of what is left by the ones before. */
export function spacesIn(level: Uint16Array, width: number): Space[] {
  const length = level.length / width;
  const left = level.slice();
  const spaces: Space[] = [];
  for (;;) {
    let best: Space | null = null;
    for (let start = 0; start < left.length; start++) {
      if (!left[start]) continue;
      const [x, z] = [start % width, Math.floor(start / width)];
      let wide = width - x;
      for (let long = 1; z + long <= length && wide; long++) {
        let run = 0;
        while (run < wide && left[(z + long - 1) * width + x + run] === left[start]) run++;
        wide = run;
        if (wide && roominess(wide, long) > (best ? roominess(best.width, best.length) : 0)) best = { x, z, width: wide, length: long };
      }
    }
    if (!best) break;
    spaces.push(best);
    for (let z = best.z; z < best.z + best.length; z++) left.fill(0, z * width + best.x, z * width + best.x + best.width);
  }
  return spaces;
}

/** The roomiest clear rectangle with this place in it, or null where something stands. */
export function spaceAt(level: Uint16Array, width: number, x: number, z: number): Space | null {
  const length = level.length / width;
  const here = x >= 0 && z >= 0 && x < width && z < length ? level[z * width + x] : 0;
  if (!here) return null;
  /** How far the floor goes on from a row's place under `x`, to either side. */
  const reach = (row: number, step: 1 | -1) => {
    let far = 0;
    while (x + step * (far + 1) >= 0 && x + step * (far + 1) < width && level[row * width + x + step * (far + 1)] === here) far++;
    return far;
  };
  let best: Space = { x, z, width: 1, length: 1 };
  let [left, right] = [width, width];
  for (let from = z; from >= 0 && level[from * width + x] === here; from--) {
    [left, right] = [Math.min(left, reach(from, -1)), Math.min(right, reach(from, 1))];
    let [l, r] = [left, right];
    for (let to = z; to < length && level[to * width + x] === here; to++) {
      [l, r] = [Math.min(l, reach(to, -1)), Math.min(r, reach(to, 1))];
      if (roominess(l + r + 1, to - from + 1) > roominess(best.width, best.length)) best = { x: x - l, z: from, width: l + r + 1, length: to - from + 1 };
    }
  }
  return best;
}

export const PASSABLE = /air$|carpet|torch|lantern|flower|_tulip|poppy|dandelion|orchid|allium|bluet|daisy|button|sign|pressure_plate|banner|chain|door|rail$|ladder|vine|candle|lever|item_frame|tripwire|^minecraft:(short_|tall_)?grass$|fern$|sapling|petals|light$|water|snow$|fire$|cobweb|lichen|roots|string|sprouts|mushroom$|_head$|_skull$|leaf_litter/;
const GLASS = /glass|iron_bars|copper_bars/;
export const DOOR = /(?<!trap)door$/;

const HEADROOM = 2;
/** The least a floor and a room count for, in blocks. */
const LEAST_FLOOR = 10;
const LEAST_ROOM = 6;
/** The largest room of a floor has at least this many places, or it is a crawl space under the roof. */
const LEAST_MAIN_ROOM = 14;
/** Floors are no closer together than this. */
const LEAST_RISE = 3;
/** An opening this wide or less is a door or a window. */
const WIDEST_OPENING = 2;
/** A taller hole without glass is an open side, as under the eaves. */
const TALLEST_HOLE = 3;
/** A shuttered or open window over a sill is this wide at most. */
const WIDEST_SILL = 3;
/** Large halls have wider ways in: up to a quarter of the build, and no more than this. */
const WIDEST_ENTRANCE = 5;
/** The least part of a floor one can stand on: a few beams over a hall are no floor. */
const LEAST_FOOTING = 0.45;
/** How far behind a wall a room may lie and still be hidden by it. */
const HIDES_FOR = 6;

/** A raised part smaller than this is furniture. */
const LEAST_RAISED = 6;

type Kinds = { solid: Uint8Array; glass: Uint8Array; door: Uint8Array; stairs: Uint8Array; shut: Uint8Array };

export type HouseReader = {
  floors: () => Floor[];
  plan: (floors: Floor[], at: number) => FloorPlan;
};

export function readHouse(volume: Pick<SchematicVolume, "width" | "height" | "length" | "blocks" | "palette">): HouseReader {
  const { width, height, length, blocks, palette } = volume;
  const area = width * length;
  const names = palette.map(baseName);
  const kinds: Kinds = {
    solid: Uint8Array.from(names, (name) => (PASSABLE.test(name) ? 0 : 1)),
    glass: Uint8Array.from(names, (name) => (GLASS.test(name) ? 1 : 0)),
    door: Uint8Array.from(names, (name) => (DOOR.test(name) ? 1 : 0)),
    stairs: Uint8Array.from(names, (name) => (/_stairs$/.test(name) ? 1 : 0)),
    shut: Uint8Array.from(palette, (state) => (/_trapdoor\[.*open=false/.test(state) ? 1 : 0)),
  };
  const kindAt = (kind: Uint8Array, x: number, y: number, z: number) =>
    x >= 0 && z >= 0 && y >= 0 && x < width && z < length && y < height ? kind[blocks[idxXyz(x, y, z, width, length)]] : 0;
  const solid = (x: number, y: number, z: number) => kindAt(kinds.solid, x, y, z);

  /** The highest solid layer of each column. */
  const topOf = new Int16Array(area).fill(-1);
  for (let y = 0; y < height; y++) for (let z = 0; z < length; z++) for (let x = 0; x < width; x++) if (solid(x, y, z)) topOf[z * width + x] = y;

  /** Columns with something in the way of someone standing in this layer. */
  function blocked(base: number): Uint8Array {
    const out = new Uint8Array(area);
    for (let z = 0; z < length; z++) for (let x = 0; x < width; x++) {
      for (let y = base; y < base + HEADROOM; y++) if (solid(x, y, z) || kindAt(kinds.door, x, y, z)) out[z * width + x] = 1;
    }
    return out;
  }

  /** Where something `wide` blocks across gets to from beyond the build. */
  function reachOutside(block: Uint8Array, wide: number): Uint8Array {
    const [w, l] = [width + 2 * wide, length + 2 * wide];
    // How many columns are blocked before each place, in both directions: whether a square is free is then four numbers away.
    const across = width + 1;
    const before = new Int32Array(across * (length + 1));
    for (let z = 0; z < length; z++) {
      let row = 0;
      for (let x = 0; x < width; x++) {
        row += block[z * width + x];
        before[(z + 1) * across + x + 1] = before[z * across + x + 1] + row;
      }
    }
    const free = (x: number, z: number) => {
      const x0 = Math.max(0, x - wide);
      const x1 = Math.min(width, x);
      const z0 = Math.max(0, z - wide);
      const z1 = Math.min(length, z);
      return x1 <= x0 || z1 <= z0 || before[z1 * across + x1] - before[z0 * across + x1] - before[z1 * across + x0] + before[z0 * across + x0] === 0;
    };
    const seen = new Uint8Array(w * l);
    const queue = [0];
    seen[0] = 1;
    while (queue.length) {
      const at = queue.pop()!;
      const x = at % w;
      const z = Math.floor(at / w);
      for (let side = 0; side < SIDES.length; side++) {
        const nx = x + SIDES[side][0];
        const nz = z + SIDES[side][1];
        if (nx < 0 || nz < 0 || nx > w - wide || nz > l - wide || seen[nz * w + nx] || !free(nx, nz)) continue;
        seen[nz * w + nx] = 1;
        queue.push(nz * w + nx);
      }
    }
    // A column is reached when the square got to any of the places that cover it: counted the same way.
    const wider = w + 1;
    const got = new Int32Array(wider * (l + 1));
    for (let z = 0; z < l; z++) {
      let row = 0;
      for (let x = 0; x < w; x++) {
        row += seen[z * w + x];
        got[(z + 1) * wider + x + 1] = got[z * wider + x + 1] + row;
      }
    }
    const outside = new Uint8Array(area);
    for (let z = 0; z < length; z++) for (let x = 0; x < width; x++) {
      const [x0, x1, z0, z1] = [x + 1, x + wide + 1, z + 1, z + wide + 1];
      if (got[z1 * wider + x1] - got[z0 * wider + x1] - got[z1 * wider + x0] + got[z0 * wider + x0]) outside[z * width + x] = 1;
    }
    return outside;
  }

  /** Of the four sides of each column, how many have one of `marks`, with nothing of `stop` before it. */
  function sidesWith(marks: Uint8Array, stop?: Uint8Array): Uint8Array {
    const sides = new Uint8Array(area);
    const sweep = (weight: number, count: number, size: number, index: (line: number, at: number) => number) => {
      for (let line = 0; line < count; line++) for (const back of [false, true]) {
        let met = 0;
        for (let i = 0; i < size; i++) {
          const cell = index(line, back ? size - 1 - i : i);
          // Two opposite sides can be told from two next to each other.
          sides[cell] += met * weight;
          if (marks[cell]) met = 1;
          else if (stop?.[cell]) met = 0;
        }
      }
    };
    sweep(1, length, width, (line, at) => line * width + at);
    sweep(4, width, length, (line, at) => at * width + line);
    return sides;
  }

  type Look = { block: Uint8Array; air: Uint8Array; outside: Uint8Array; inside: Uint8Array; stands: number; footing: number };

  /** What `floors` has looked at so far: the layers it keeps are looked at again for their plans. */
  let looked: Map<number, Look> | null = null;

  function look(base: number): Look {
    const known = looked?.get(base);
    if (known) return known;
    const found = lookAt(base);
    looked?.set(base, found);
    return found;
  }

  function lookAt(base: number): Look {
    const block = blocked(base);
    const air = reachOutside(block, WIDEST_OPENING + 1);
    const entrance = Math.min(WIDEST_ENTRANCE, Math.round(Math.min(width, length) / 4) - 1);
    const outside = entrance > WIDEST_OPENING ? reachOutside(block, entrance + 1) : air;
    const could = outside.map((out, cell) => (!out && topOf[cell] >= base + HEADROOM ? 1 : 0));
    const inside = sidesWith(block).map((sides, cell) => (sides === 10 && could[cell] ? 1 : 0));
    // The middle of a hall with ways in on all sides has no walls in line with it, but lies between places that do.
    for (let round = 0; round < 3; round++) {
      sidesWith(inside, block).forEach((sides, cell) => {
        if (could[cell] && ((sides & 3) === 2 || sides >> 2 === 2)) inside[cell] = 1;
      });
    }
    let stands = 0;
    let free = 0;
    for (let cell = 0; cell < area; cell++) {
      if (!inside[cell] || block[cell]) continue;
      free++;
      if (solid(cell % width, base - 1, Math.floor(cell / width))) stands++;
    }
    return { block, air, outside, inside, stands, footing: free ? stands / free : 0 };
  }

  function floors(): Floor[] {
    looked = new Map();
    try {
      return floorsFound();
    } finally {
      looked = null;
    }
  }

  function floorsFound(): Floor[] {
    const counts = Array.from({ length: height }, (_, base) => {
      if (!base) return 0;
      // Most layers are not worth a closer look.
      let places = 0;
      for (let z = 0; z < length; z++) for (let x = 0; x < width; x++) {
        if (topOf[z * width + x] >= base + HEADROOM && solid(x, base - 1, z) && !solid(x, base, z) && !solid(x, base + 1, z)) places++;
      }
      if (places < LEAST_FLOOR) return 0;
      const { stands, footing } = look(base);
      return footing < LEAST_FOOTING ? 0 : stands;
    });
    const most = Math.max(0, ...counts);
    const found: number[] = [];
    for (const base of counts.map((_, i) => i).sort((a, b) => counts[b] - counts[a] || a - b)) {
      if (counts[base] < Math.max(LEAST_FLOOR, most * 0.12)) break;
      if (found.every((other) => Math.abs(other - base) >= LEAST_RISE)) found.push(base);
    }
    const all = found.sort((a, b) => a - b).map((base) => ({ base, name: "" }));
    return all.filter((_, i) => (plan(all, i).rooms[0]?.cells ?? 0) >= LEAST_MAIN_ROOM).map(({ base }, i) => ({ base, name: String(i + 1) }));
  }

  function plan(all: Floor[], at: number): FloorPlan {
    const { base } = all[at];
    const { block, air, outside, inside } = look(base);
    const next = all[at + 1]?.base ?? height + 1;
    const room = new Uint8Array(area);
    const wall = new Uint8Array(area);
    const ceiling = new Uint16Array(area);
    const over = (x: number, z: number) => solid(x, base + HEADROOM, z);
    /** What stands in a room reaches no higher than one's head; a wall or a post goes on above it, maybe with a hole. */
    const tall = (x: number, z: number) => !!over(x, z) && !!(solid(x, base, z) || solid(x, base + 1, z));
    const under = (x: number, z: number) => !!over(x, z) && !tall(x, z);
    const sill = (x: number, z: number) => !!solid(x, base, z) && !solid(x, base + 1, z) && !over(x, z) && !!(solid(x, base + 3, z) || solid(x, base + 4, z));
    /** A hole in a wall, like `kind`: wall on both sides, and no deeper than two. */
    const hole = (kind: typeof under, widest: number, x: number, z: number) =>
      kind(x, z) &&
      ([[1, 0], [0, 1]] as const).some(([dx, dz]) => {
        if (kind(x + dz, z + dx) && kind(x - dz, z - dx)) return false;
        let wide = 1;
        for (const way of [1, -1]) {
          let step = way;
          while (wide <= widest && kind(x + dx * step, z + dz * step)) [wide, step] = [wide + 1, step + way];
          if (!tall(x + dx * step, z + dz * step)) return false;
        }
        return wide <= widest;
      });
    for (let cell = 0; cell < area; cell++) {
      const [x, z] = [cell % width, Math.floor(cell / width)];
      if (inside[cell] && !tall(x, z) && !kindAt(kinds.door, x, base, z) && !hole(under, WIDEST_OPENING, x, z) && !hole(sill, WIDEST_SILL, x, z)) {
        room[cell] = 1;
        let y = base + HEADROOM;
        // Trapdoors laid flat overhead are part of the ceiling.
        while (y < height && !solid(x, y, z) && !kindAt(kinds.shut, x, y, z)) y++;
        ceiling[cell] = y;
      }
    }
    // Nooks between beams outside look like tiny rooms.
    const rooms = roomsIn(room);
    for (let cell = 0; cell < area; cell++) {
      const [x, z] = [cell % width, Math.floor(cell / width)];
      if (!block[cell] || room[cell]) continue;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (x + dx >= 0 && z + dz >= 0 && x + dx < width && z + dz < length && room[(z + dz) * width + x + dx]) wall[cell] = 1;
      }
    }
    const heights = [...ceiling].filter((_, cell) => room[cell]).sort((a, b) => a - b);
    const usual = heights[Math.floor(heights.length * 0.6)] ?? base + 3;
    const top = Math.min(next - 1, Math.max(base + 3, Math.min(usual, base + 6)));
    const hides = new Uint8Array(area);
    for (let cell = 0; cell < area; cell++) {
      if (room[cell]) continue;
      const [x, z] = [cell % width, Math.floor(cell / width)];
      /** How far behind it a room starts. */
      const roomBehind = (dx: number, dz: number) => {
        for (let far = 1; far <= HIDES_FOR; far++) {
          const [cx, cz] = [x - dx * far, z - dz * far];
          if (cx < 0 || cz < 0 || cx >= width || cz >= length) return Infinity;
          if (room[cz * width + cx]) return far;
        }
        return Infinity;
      };
      const behind = SIDES.map(([dx, dz]) => roomBehind(dx, dz));
      // A wall also has a room beyond its end; what counts is the room it stands along.
      const nearest = Math.min(...behind);
      behind.forEach((far, side) => {
        if (far <= HIDES_FOR && far === nearest) hides[cell] |= 1 << side;
      });
      if (hides[cell]) continue;
      CORNERS.forEach(([a, b], corner) => {
        if (roomBehind(SIDES[a][0], SIDES[b][1]) <= HIDES_FOR) hides[cell] |= 16 << corner;
      });
    }
    const level = levels(base, room);
    const stump = new Uint16Array(area);
    for (let cell = 0; cell < area; cell++) {
      if (room[cell]) continue;
      const [x, z] = [cell % width, Math.floor(cell / width)];
      stump[cell] = base;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (x + dx >= 0 && z + dz >= 0 && x + dx < width && z + dz < length) stump[cell] = Math.max(stump[cell], level[(z + dz) * width + x + dx]);
      }
    }
    const eaves = new Uint16Array(area);
    for (let cell = 0; cell < area; cell++) {
      if (room[cell] || wall[cell]) continue;
      const [x, z] = [cell % width, Math.floor(cell / width)];
      let y = base + 1;
      while (y < height && (!solid(x, y, z) || solid(x, y - 1, z))) y++;
      if (y < height) eaves[cell] = y;
    }
    return { base, top, room, wall, outside, ceiling, hides, level, stump, eaves, rooms, spaces: spacesIn(level, width), openings: openingsIn(base, top, room, air.map((open, cell) => (open && !room[cell] ? 1 : 0))) };
  }

  /** How high one stands in each place of a room. */
  function levels(base: number, room: Uint8Array): Uint16Array {
    const level = new Uint16Array(area);
    for (let cell = 0; cell < area; cell++) {
      if (!room[cell]) continue;
      const [x, z] = [cell % width, Math.floor(cell / width)];
      const under = [base + 1, base, base - 1].find((y) => solid(x, y, z));
      if (under !== undefined) level[cell] = kindAt(kinds.stairs, x, under, z) ? 0 : under + 1;
      // Some floors are laid with trapdoors.
      else if (kindAt(kinds.shut, x, base - 1, z) || kindAt(kinds.shut, x, base, z)) level[cell] = base;
    }
    const seen = new Uint8Array(area);
    for (let start = 0; start < area; start++) {
      if (level[start] <= base || seen[start]) continue;
      const cells = [start];
      seen[start] = 1;
      for (const cell of cells) {
        const [x, z] = [cell % width, Math.floor(cell / width)];
        for (const [dx, dz] of SIDES) {
          const next = (z + dz) * width + x + dx;
          if (x + dx < 0 || z + dz < 0 || x + dx >= width || z + dz >= length || seen[next] || level[next] !== level[start]) continue;
          seen[next] = 1;
          cells.push(next);
        }
      }
      if (cells.length < LEAST_RAISED) for (const cell of cells) level[cell] = 0;
    }
    return level;
  }

  /** Rooms joined by what one can walk through, dropping tiny ones and strips under the eaves from `room` as well. */
  function roomsIn(room: Uint8Array): Room[] {
    const seen = new Uint8Array(area);
    const rooms: Room[] = [];
    const strips: { room: Room; cells: number[] }[] = [];
    for (let start = 0; start < area; start++) {
      if (!room[start] || seen[start]) continue;
      const cells = [start];
      seen[start] = 1;
      for (const cell of cells) {
        const [x, z] = [cell % width, Math.floor(cell / width)];
        for (const [dx, dz] of SIDES) {
          const [nx, nz] = [x + dx, z + dz];
          const next = nz * width + nx;
          if (nx < 0 || nz < 0 || nx >= width || nz >= length || !room[next] || seen[next]) continue;
          seen[next] = 1;
          cells.push(next);
        }
      }
      if (cells.length < LEAST_ROOM) {
        for (const cell of cells) room[cell] = 0;
        continue;
      }
      const xs = cells.map((cell) => cell % width);
      const zs = cells.map((cell) => Math.floor(cell / width));
      const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
      const found = { cells: cells.length, x: x0, z: z0, width: x1 - x0 + 1, length: z1 - z0 + 1 };
      const at = (x: number, z: number) => x < width && z < length && room[z * width + x];
      const broad = cells.some((cell) => {
        const [x, z] = [cell % width, Math.floor(cell / width)];
        return [1, 2].every((n) => at(x + n, z) && at(x, z + n)) && at(x + 1, z + 1) && at(x + 2, z + 2);
      });
      if (broad) rooms.push(found);
      else strips.push({ room: found, cells });
    }
    if (!rooms.length) return strips.map((strip) => strip.room).sort((a, b) => b.cells - a.cells);
    for (const { cells } of strips) for (const cell of cells) room[cell] = 0;
    return rooms.sort((a, b) => b.cells - a.cells);
  }

  /** Whether an open way has something over it. */
  function doorHead(x: number, z: number, base: number, top: number): boolean {
    for (let y = base + HEADROOM; y <= top; y++) if (solid(x, y, z)) return true;
    return false;
  }

  /** Glass, doors and holes with a room on one side and the open air on the other, joined into rectangles. */
  function openingsIn(base: number, top: number, room: Uint8Array, outside: Uint8Array): Opening[] {
    const at = (marks: Uint8Array, x: number, z: number, beyond: number) => (x < 0 || z < 0 || x >= width || z >= length ? beyond : marks[z * width + x]);
    const open = new Map<string, { kind: Opening["kind"]; along: "x" | "z"; across: number; out: 1 | -1; cells: Map<number, number[]> }>();
    for (let z = 0; z < length; z++) for (let x = 0; x < width; x++) {
      if (room[z * width + x] || outside[z * width + x]) continue;
      const side = SIDES.find(([dx, dz]) => at(outside, x + dx, z + dz, 1) && at(room, x - dx, z - dz, 0));
      if (!side) continue;
      const [dx, dz] = side;
      const door = kindAt(kinds.door, x, base, z) || (!solid(x, base, z) && !solid(x, base + 1, z));
      const layers: number[] = [];
      for (let y = base; y < top; y++) if (kindAt(kinds.glass, x, y, z) || kindAt(kinds.door, x, y, z) || !solid(x, y, z)) layers.push(y);
      if (!layers.length) continue;
      // A hole is a window only with something above and below it, or it is a gap in the wall.
      const [first, last] = [layers[0], layers[layers.length - 1]];
      const glazed = layers.some((y) => kindAt(kinds.glass, x, y, z));
      if (!door && !glazed && !(first > base && last - first < TALLEST_HOLE && solid(x, last + 1, z))) continue;
      if (door && !kindAt(kinds.door, x, base, z) && !doorHead(x, z, base, top)) continue;
      const along = dx ? "z" : "x";
      const across = dx ? x : z;
      const out = (dx || dz) as 1 | -1;
      const kind = door ? "door" : "window";
      const key = `${kind} ${along} ${across} ${out}`;
      const line = open.get(key) ?? { kind, along, across, out, cells: new Map() };
      line.cells.set(dx ? z : x, door ? layers.filter((y, i) => y === base + i) : layers);
      open.set(key, line);
    }
    return [...open.values()].flatMap(({ cells, ...line }) => {
      const found: Opening[] = [];
      for (const [place, layers] of [...cells].sort((a, b) => a[0] - b[0])) {
        const [low, high] = [layers[0], layers[layers.length - 1]];
        const last = found.find((other) => other.to === place - 1 && other.low === low && other.high === high);
        if (last) last.to = place;
        else found.push({ ...line, from: place, to: place, low, high });
      }
      return found;
    });
  }

  return { floors, plan };
}
