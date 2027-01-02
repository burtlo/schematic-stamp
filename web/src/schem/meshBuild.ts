import type { Stand } from "./armorStand";
import { finishOf } from "./finish";
import { lightNumbers, spreadLight, type LightGrid, type LightNumbers } from "./light";

export type Quad = {
  verts: number[][];
  uvs: number[][];
  shade: number;
  tint: number[];
  cull?: string;
  /** 1 when the model has no soft corner shading: plants, torches. */
  flat?: number;
  /** Light the face shows whatever falls on it, 0 to 15. */
  glow?: number;
};

export type BakedState = {
  opaque: boolean;
  /** Left out for a plain solid block, and for a clear one that gives no light. */
  light?: LightNumbers;
  quads: Quad[];
};

export type McAssets = {
  empty: string[];
  atlas: string;
  packName?: string;
  /** The states read so far; `loadModels` adds a stamp's before it is drawn. */
  states: Record<string, BakedState>;
  /** Smaller copies of the atlas for blocks seen from afar, largest first. */
  mips?: string[];
  /** Full solid blocks on offer to build with: [state, name, 1 when ordinary]; absent in older exports. */
  solids?: [string, string, number][];
  /** Every block on offer: [item id, block id, name, family]. This and the rest are absent in older exports. */
  blocks?: [string, string, string, string][];
  walls?: Record<string, [string, string]>;
  families?: Record<string, { props: Record<string, string[]>; usual: Record<string, string> }>;
  looks?: string[];
};

export type MeshArrays = {
  opaqueVertices?: number;
  positions: Float32Array;
  uvs: Float32Array;
  /** Tint and shade as the game multiplies them into the texture: sRGB values, not linear ones. */
  colors: Float32Array;
  /** Block and sky light at each corner, 0 to 15. */
  lights: Float32Array;
  /** For the pretty view, two numbers at each corner: light given off, 0 to 15, and what it is made of (see `WATER` and `EMBER`). */
  surfaces: Uint8Array;
  /** For the pretty view, four numbers at each corner: the color of the block light, and how glossy the block is. */
  tones: Uint8Array;
  /** With `apart`: the block each corner belongs to. */
  cells?: Uint16Array;
  grid: LightGrid;
  center: [number, number, number];
  min: [number, number, number];
  max: [number, number, number];
  extent: number;
};

const CULL_DELTA: Record<string, [number, number, number]> = {
  east: [1, 0, 0],
  west: [-1, 0, 0],
  up: [0, 1, 0],
  down: [0, -1, 0],
  south: [0, 0, 1],
  north: [0, 0, -1],
};

const TRIANGLES: Array<[number, number, number]> = [
  [0, 1, 2],
  [0, 2, 3],
];
const FLIPPED_TRIANGLES: Array<[number, number, number]> = [
  [0, 1, 3],
  [1, 2, 3],
];

export function baseName(state: string): string {
  const bracket = state.indexOf("[");
  return bracket === -1 ? state : state.slice(0, bracket);
}

export function idxXyz(x: number, y: number, z: number, width: number, length: number): number {
  return x + z * width + y * width * length;
}

export type VoxelHidden = (x: number, y: number, z: number) => boolean;

function isEmpty(state: string, empty: Set<string>, x: number, y: number, z: number, hidden?: VoxelHidden): boolean {
  if (hidden?.(x, y, z)) return true;
  return empty.has(baseName(state));
}

function neighborOk(
  face: string | undefined,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  length: number,
  stateAt: (x: number, y: number, z: number) => string,
  assets: McAssets,
  empty: Set<string>,
  hidden?: VoxelHidden,
): boolean {
  if (!face || !(face in CULL_DELTA)) return true;
  const [dx, dy, dz] = CULL_DELTA[face];
  const nx = x + dx;
  const ny = y + dy;
  const nz = z + dz;
  if (nx < 0 || ny < 0 || nz < 0 || nx >= width || ny >= height || nz >= length) return true;
  const neighbor = stateAt(nx, ny, nz);
  if (isEmpty(neighbor, empty, nx, ny, nz, hidden)) return true;
  if (assets.states[neighbor]?.opaque) return false;
  const base = baseName(neighbor);
  return !(SELF_CULLING.test(base) && base === baseName(stateAt(x, y, z)));
}

/** Clear blocks that hide the faces they share with the same block, as glass and water do in game. */
const SELF_CULLING = /^minecraft:(water|bubble_column|ice|frosted_ice|slime_block|honey_block|glass|tinted_glass|[a-z_]+_stained_glass)$/;

const OPPOSITE: Record<string, string> = { east: "west", west: "east", up: "down", down: "up", south: "north", north: "south" };

/** Which way the other half of a door or bed is. */
function otherHalf(state: string): string | undefined {
  if (/_door\[/.test(state)) return state.includes("half=upper") ? "down" : "up";
  if (!/_bed\[/.test(state)) return undefined;
  const facing = /facing=(\w+)/.exec(state)?.[1] ?? "north";
  return state.includes("part=head") ? OPPOSITE[facing] : facing;
}

const caps = new WeakMap<BakedState, Quad | null>();

/** The face that closes half a door or bed where the other half goes. Models leave it out, so a half alone looks hollow. */
function halfCap(state: string, baked: BakedState): Quad | null {
  let cap = caps.get(baked);
  if (cap === undefined) {
    cap = madeCap(baked.quads, otherHalf(state));
    caps.set(baked, cap);
  }
  return cap;
}

function madeCap(quads: Quad[], toward: string | undefined): Quad | null {
  if (!toward) return null;
  const axis = CULL_DELTA[toward].findIndex((n) => n !== 0);
  const side = CULL_DELTA[toward][axis] > 0 ? 1 : 0;
  const lying = (at: number) => quads.filter((quad) => quad.verts.every((v) => Math.abs(v[axis] - at) < 1e-3));
  if (lying(side).length) return null;
  const size = ({ verts }: Quad) => [0, 1, 2].reduce((sum, i) => sum + Math.max(...verts.map((v) => v[i])) - Math.min(...verts.map((v) => v[i])), 0);
  // The outer end turned over, without a bed's legs; its corners go the other way round to face outward.
  const end = lying(1 - side).sort((a, b) => size(b) - size(a))[0];
  if (!end) return null;
  return {
    ...end,
    verts: end.verts.map((v) => v.map((n, i) => (i === axis ? 1 - n : n))).reverse(),
    uvs: [...end.uvs].reverse(),
    shade: toward === "up" ? 1 : toward === "down" ? 0.5 : end.shade,
    cull: toward,
  };
}

/** How much light a face corner keeps by how many of the cells around it are open (Minecraft's smooth lighting). */
export const AO_LEVELS = [0.4, 0.6, 0.8, 1];

type CornerLight = { shade: number; block: number; sky: number; /** Color of the block light, when it differs around the build. */ tone?: number[] };

/** Faces that only show while blocks are apart are lit as if nothing were next to them. */
const OPEN_AIR: CornerLight[] = Array.from({ length: 4 }, () => ({ shade: 0.9, block: 0, sky: 14 }));

/** What stays the same for every copy of a quad: which way it looks, and how near each corner is to its block's. */
type QuadShape = { axis: number; t1: number; t2: number; out: number; outside: boolean; weights: number[][] };

const shapes = new WeakMap<Quad, QuadShape>();

function shapeOf(quad: Quad): QuadShape {
  const known = shapes.get(quad);
  if (known) return known;
  const { verts } = quad;
  const [a, b, c] = verts;
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const size = n.map(Math.abs);
  const axis = size[1] >= size[0] && size[1] >= size[2] ? 1 : size[2] >= size[0] ? 2 : 0;
  const out = Math.sign(n[axis]) || 1;
  const level = verts.every((vert) => Math.abs(vert[axis] - a[axis]) < 1e-4);
  const [t1, t2] = [0, 1, 2].filter((i) => i !== axis);
  const weights = verts.map((vert) => {
    const p = Math.min(1, Math.max(0, vert[t1]));
    const q = Math.min(1, Math.max(0, vert[t2]));
    return [(1 - p) * (1 - q), p * (1 - q), (1 - p) * q, p * q];
  });
  const shape = { axis, t1, t2, out, outside: level && (out > 0 ? a[axis] > 0.999 : a[axis] < 0.001), weights };
  shapes.set(quad, shape);
  return shape;
}

/** The mean of four cells' light, where cells without any count as the middle one unless that is nearly dark. */
function blend(a: number, b: number, c: number, middle: number, fill: boolean): number {
  return fill ? ((a || middle) + (b || middle) + (c || middle) + middle) / 4 : (a + b + c + middle) / 4;
}

/** Light at the four corners of the block face being worked on; used again for every quad. */
const cornerShade = [0, 0, 0, 0];
const cornerBlock = [0, 0, 0, 0];
const cornerSky = [0, 0, 0, 0];
const cornerTone = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];

/** Color of the light at a corner: that of the cells around it, by how brightly each is lit. */
function mixTones(into: number[], cells: number[], tones: Uint8Array, block: Uint8Array): void {
  let total = 0;
  into.fill(0);
  for (const at of cells) {
    const level = block[at] + 0.01;
    total += level;
    for (let k = 0; k < 3; k++) into[k] += tones[at * 3 + k] * level;
  }
  for (let k = 0; k < 3; k++) into[k] /= total;
}

/**
 * Light and shade at each corner of a quad, as the game's smooth lighting has it: a face on the outside of its block
 * is lit by the cells in front of it, one further in by the cells beside its own.
 */
export function quadLight(quad: Quad, x: number, y: number, z: number, grid: LightGrid): CornerLight[] {
  const { axis, t1, t2, out, outside, weights } = shapeOf(quad);
  const { block, sky, dark, lamp, solid, steps, tones } = grid;
  const own = grid.cell(x, y, z);
  const front = out * steps[axis];
  const moved = outside || solid[own] === 1;
  const base = moved ? own + front : own;
  const glow = quad.glow ?? 0;
  if (quad.flat || lamp[own]) {
    const flat = { shade: 1, block: Math.max(block[base], glow), sky: Math.max(sky[base], glow), tone: tones ? [tones[base * 3], tones[base * 3 + 1], tones[base * 3 + 2]] : undefined };
    return weights.map(() => flat);
  }
  // Beyond the ring of cells kept around the build there is only open air.
  const at1 = t1 === 0 ? x : y;
  const at2 = t2 === 2 ? z : y;
  const end1 = t1 === 0 ? grid.width : grid.height;
  const end2 = t2 === 2 ? grid.length : grid.height;
  const ahead = (axis === 0 ? x : axis === 1 ? y : z) + (moved ? 2 * out : out);
  const seen = ahead >= -1 && ahead <= (axis === 0 ? grid.width : axis === 1 ? grid.height : grid.length);
  const fill = block[base] > 2 || sky[base] > 2;
  for (let i = 0; i < 4; i++) {
    const d1 = i & 1 ? 1 : -1;
    const d2 = i & 2 ? 1 : -1;
    const side1 = at1 + d1 >= -1 && at1 + d1 <= end1 ? base + d1 * steps[t1] : base;
    const side2 = at2 + d2 >= -1 && at2 + d2 <= end2 ? base + d2 * steps[t2] : base;
    const boxed = solid[side1] && solid[side2] && (!seen || (solid[side1 + front] && solid[side2 + front]));
    const diagonal = boxed ? side1 : side1 + side2 - base;
    cornerShade[i] = AO_LEVELS[3 - dark[side1] - dark[side2] - dark[diagonal]];
    cornerBlock[i] = blend(block[side1], block[side2], block[diagonal], block[base], fill);
    if (tones) mixTones(cornerTone[i], [base, side1, side2, diagonal], tones, block);
    cornerSky[i] = blend(sky[side1], sky[side2], sky[diagonal], sky[base], fill);
  }
  return weights.map(([a, b, c, d]) => ({
    shade: cornerShade[0] * a + cornerShade[1] * b + cornerShade[2] * c + cornerShade[3] * d,
    block: Math.max(glow, cornerBlock[0] * a + cornerBlock[1] * b + cornerBlock[2] * c + cornerBlock[3] * d),
    sky: Math.max(glow, cornerSky[0] * a + cornerSky[1] * b + cornerSky[2] * c + cornerSky[3] * d),
    tone: tones ? [0, 1, 2].map((k) => cornerTone[0][k] * a + cornerTone[1][k] * b + cornerTone[2][k] * c + cornerTone[3][k] * d) : undefined,
  }));
}

/** How high an armour stand's eyes are, where the game takes its light: its feet may be in a dark hole under the floor. */
const STAND_EYES = 1.7775;

/** The one light a cart, a cushion or an armour stand is drawn in, as in the game: that of the open cell it is in, or the one above. */
function standLight(stand: Stand, grid: LightGrid): { block: number; sky: number; tone: ArrayLike<number> } {
  const within = (v: number, size: number) => Math.min(size, Math.max(-1, Math.floor(v)));
  const lit = stand.y + (baseName(stand.state) === "minecraft:armor_stand" ? STAND_EYES : 0.5);
  const [x, y, z] = [within(stand.x, grid.width), within(lit, grid.height), within(stand.z, grid.length)];
  const own = grid.cell(x, y, z);
  const at = grid.solid[own] ? grid.cell(x, within(y + 1, grid.height), z) : own;
  return { block: grid.block[at], sky: grid.sky[at], tone: grid.tones ? grid.tones.subarray(at * 3, at * 3 + 3) : grid.tone };
}

/** Least gap, in blocks, between a face and the neighbour's surface behind it; any closer and the two flicker from afar. */
const FACE_GAP = 0.004;

/**
 * A quad's corners, lifted off the neighbour's surface when the model puts it a hair above: the strips
 * along the foot of iron bars, the inside of a spawner. Faces on the block's edge stay where they are.
 */
export function liftedVerts(verts: number[][]): number[][] {
  const [a, b, c] = verts;
  const axis = [0, 1, 2].find((i) => verts.every((v) => Math.abs(v[i] - a[i]) < 1e-6));
  if (axis === undefined) return verts;
  const [t1, t2] = [(axis + 1) % 3, (axis + 2) % 3];
  const facing = Math.sign((b[t1] - a[t1]) * (c[t2] - a[t2]) - (b[t2] - a[t2]) * (c[t1] - a[t1]));
  // Only a face looking into its block has the neighbour's surface right behind it, facing the same way.
  const gap = facing > 0 ? a[axis] : 1 - a[axis];
  if (facing === 0 || gap < 1e-6 || gap >= FACE_GAP) return verts;
  const plane = facing > 0 ? FACE_GAP : 1 - FACE_GAP;
  return verts.map((v) => v.map((n, i) => (i === axis ? plane : n)));
}

/** Blocks drawn after everything solid, without writing depth, so they never hide what is behind them. */
const TRANSLUCENT = /(?:^|[:_])(?:glass|glass_pane)$|^(?:minecraft:)?(?:ice|frosted_ice|slime_block|honey_block|nether_portal|water|bubble_column)$/;

/** Clear surfaces, by how they reflect. */
export const WATER = 1;
export const GLASS = 2;

export function buildSchematicMesh(
  width: number,
  height: number,
  length: number,
  blocks: Uint16Array,
  palette: string[],
  assets: McAssets,
  hidden?: VoxelHidden,
  stands: Stand[] = [],
  /** The light to draw in, when these blocks are only some of those there. */
  given?: LightGrid,
  /** Draw every block whole, for when they move one by one, and say which block each corner belongs to. */
  apart = false,
): MeshArrays {
  const empty = new Set(assets.empty);
  const opaque = { positions: [] as number[], uvs: [] as number[], colors: [] as number[], lights: [] as number[], surfaces: [] as number[], tones: [] as number[] };
  const glass = { positions: [] as number[], uvs: [] as number[], colors: [] as number[], lights: [] as number[], surfaces: [] as number[], tones: [] as number[] };
  const grid = given ?? spreadLight(width, height, length, blocks, palette, assets, hidden);
  const cells = { opaque: [] as number[], glass: [] as number[] };
  const lifted = new Map<Quad, number[][]>();
  const stateAt = (x: number, y: number, z: number): string =>
    palette[blocks[idxXyz(x, y, z, width, length)]] ?? "minecraft:air";

  for (let z = 0; z < length; z++) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const state = stateAt(x, y, z);
        if (isEmpty(state, empty, x, y, z, hidden)) continue;
        const baked = assets.states[state];
        if (!baked) continue;
        const block = state.split("[", 1)[0];
        const clear = TRANSLUCENT.test(block);
        const { positions, uvs, colors, lights, surfaces, tones } = clear ? glass : opaque;
        const finish = finishOf(block);
        const own = Math.max(lightNumbers(state, assets)[0], finish.glow);
        const made = block === "minecraft:water" ? WATER : clear ? GLASS : finish.kind;
        const cap = hidden && halfCap(state, baked);
        const [dx, dy, dz] = cap ? CULL_DELTA[cap.cull!] : [0, 0, 0];
        for (const quad of cap && hidden(x + dx, y + dy, z + dz) ? [...baked.quads, cap] : baked.quads) {
          const covered = !!quad.cull && !neighborOk(quad.cull, x, y, z, width, height, length, stateAt, assets, empty, hidden);
          if (covered && (!apart || clear)) continue;
          let verts = lifted.get(quad);
          if (!verts) lifted.set(quad, (verts = liftedVerts(quad.verts)));
          const [tr, tg, tb] = quad.tint;
          const lit = covered ? OPEN_AIR : quadLight(quad, x, y, z, grid);
          // Split along the brighter diagonal so the shading doesn't show a crease.
          const bright = (k: number) => lit[k].shade * (1 + lit[k].block + lit[k].sky);
          const flip = bright(0) + bright(2) < bright(1) + bright(3);
          for (const [a, b, c] of flip ? FLIPPED_TRIANGLES : TRIANGLES) {
            for (const k of [a, b, c]) {
              const [px, py, pz] = verts[k];
              const light = quad.shade * lit[k].shade;
              positions.push(px + x, py + y, pz + z);
              if (apart) (clear ? cells.glass : cells.opaque).push(x, y, z);
              uvs.push(quad.uvs[k][0], quad.uvs[k][1]);
              colors.push(tr * light, tg * light, tb * light);
              lights.push(lit[k].block, lit[k].sky);
              surfaces.push(Math.max(own, quad.glow ?? 0), made);
              const tone = lit[k].tone ?? grid.tone;
              tones.push(tone[0], tone[1], tone[2], finish.gloss);
            }
          }
        }
      }
    }
  }

  for (const stand of stands) {
    // A stand goes with the layer it stands in.
    if (hidden?.(Math.floor(stand.x), Math.floor(stand.y), Math.floor(stand.z))) continue;
    const { block, sky, tone } = standLight(stand, grid);
    for (const quad of assets.states[stand.state]?.quads ?? []) {
      const glow = quad.glow ?? 0;
      for (const k of TRIANGLES.flat()) {
        const [px, py, pz] = quad.verts[k];
        opaque.positions.push(px + stand.x - 0.5, py + stand.y, pz + stand.z - 0.5);
        if (apart) cells.opaque.push(Math.floor(stand.x), Math.floor(stand.y), Math.floor(stand.z));
        opaque.uvs.push(quad.uvs[k][0], quad.uvs[k][1]);
        opaque.colors.push(...quad.tint.map((channel) => channel * quad.shade));
        opaque.lights.push(Math.max(block, glow), Math.max(sky, glow));
        opaque.surfaces.push(glow, 0);
        opaque.tones.push(tone[0], tone[1], tone[2], 0);
      }
    }
  }

  const positions = opaque.positions.concat(glass.positions);
  if (positions.length === 0) {
    return {
      positions: new Float32Array(),
      uvs: new Float32Array(),
      colors: new Float32Array(),
      lights: new Float32Array(),
      surfaces: new Uint8Array(),
      tones: new Uint8Array(),
      grid,
      center: [width / 2, height / 2, length / 2],
      min: [0, 0, 0],
      max: [width, height, length],
      extent: 1,
    };
  }

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    minX = Math.min(minX, positions[i]);
    maxX = Math.max(maxX, positions[i]);
    minY = Math.min(minY, positions[i + 1]);
    maxY = Math.max(maxY, positions[i + 1]);
    minZ = Math.min(minZ, positions[i + 2]);
    maxZ = Math.max(maxZ, positions[i + 2]);
  }
  const min: [number, number, number] = [minX, minY, minZ];
  const max: [number, number, number] = [maxX, maxY, maxZ];
  const center: [number, number, number] = [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2];
  const extent = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) || 1;
  return {
    positions: new Float32Array(positions),
    uvs: new Float32Array(opaque.uvs.concat(glass.uvs)),
    colors: new Float32Array(opaque.colors.concat(glass.colors)),
    lights: new Float32Array(opaque.lights.concat(glass.lights)),
    surfaces: new Uint8Array(opaque.surfaces.concat(glass.surfaces)),
    tones: new Uint8Array(opaque.tones.concat(glass.tones)),
    grid,
    opaqueVertices: opaque.positions.length / 3,
    ...(apart && { cells: Uint16Array.from(cells.opaque.concat(cells.glass)) }),
    center,
    min,
    max,
    extent,
  };
}
