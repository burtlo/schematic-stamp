import type { Stand } from "./armorStand";
import { finishOf, SWAY } from "./finish";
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
  /** For the pretty view, two numbers at each corner: light given off, 0 to 15, and what it is made of (see `WATER`, `EMBER` and `SWAY`). */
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
  /** How far the farthest corner is from `center`. */
  radius: number;
};

const CULL_DELTA: Record<string, [number, number, number]> = {
  east: [1, 0, 0],
  west: [-1, 0, 0],
  up: [0, 1, 0],
  down: [0, -1, 0],
  south: [0, 0, 1],
  north: [0, 0, -1],
};

export function baseName(state: string): string {
  const bracket = state.indexOf("[");
  return bracket === -1 ? state : state.slice(0, bracket);
}

export function idxXyz(x: number, y: number, z: number, width: number, length: number): number {
  return x + z * width + y * width * length;
}

export type VoxelHidden = (x: number, y: number, z: number) => boolean;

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
const OPEN_AIR = { shade: 0.9, block: 0, sky: 14 };

/** What stays the same for every copy of a quad: which way it looks, and how near each corner is to its block's. */
type QuadShape = { axis: number; t1: number; t2: number; out: number; outside: boolean; weights: number[][]; /** Its corners, as `liftedVerts` has them. */ lifted: number[][] };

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
  const shape = { axis, t1, t2, out, outside: level && (out > 0 ? a[axis] > 0.999 : a[axis] < 0.001), weights, lifted: liftedVerts(verts) };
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

/** Light at the four corners of the quad being worked on; `toned` says whether `tone` was filled in. */
const lit = { shade: [0, 0, 0, 0], block: [0, 0, 0, 0], sky: [0, 0, 0, 0], tone: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]], toned: false };

/** Color of the light at a corner: that of the four cells around it, by how brightly each is lit. */
function mixTones(into: number[], a: number, b: number, c: number, d: number, tones: Uint8Array, block: Uint8Array): void {
  const la = block[a] + 0.01;
  const lb = block[b] + 0.01;
  const lc = block[c] + 0.01;
  const ld = block[d] + 0.01;
  const total = 0 + la + lb + lc + ld;
  for (let k = 0; k < 3; k++) into[k] = (0 + tones[a * 3 + k] * la + tones[b * 3 + k] * lb + tones[c * 3 + k] * lc + tones[d * 3 + k] * ld) / total;
}

/** Fills `lit` for a quad of the block at x, y, z; nothing is made anew, as this runs for every face of a build. */
function lightQuad(quad: Quad, shape: QuadShape, x: number, y: number, z: number, grid: LightGrid): void {
  const { axis, t1, t2, out, outside, weights } = shape;
  const { block, sky, dark, lamp, solid, steps, tones } = grid;
  const own = grid.cell(x, y, z);
  const front = out * steps[axis];
  const moved = outside || solid[own] === 1;
  const base = moved ? own + front : own;
  const glow = quad.glow ?? 0;
  lit.toned = tones !== null;
  if (quad.flat || lamp[own]) {
    const blockLight = Math.max(block[base], glow);
    const skyLight = Math.max(sky[base], glow);
    for (let k = 0; k < 4; k++) {
      lit.shade[k] = 1;
      lit.block[k] = blockLight;
      lit.sky[k] = skyLight;
      if (tones) for (let j = 0; j < 3; j++) lit.tone[k][j] = tones[base * 3 + j];
    }
    return;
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
    if (tones) mixTones(cornerTone[i], base, side1, side2, diagonal, tones, block);
    cornerSky[i] = blend(sky[side1], sky[side2], sky[diagonal], sky[base], fill);
  }
  for (let k = 0; k < 4; k++) {
    const weight = weights[k];
    const a = weight[0];
    const b = weight[1];
    const c = weight[2];
    const d = weight[3];
    lit.shade[k] = cornerShade[0] * a + cornerShade[1] * b + cornerShade[2] * c + cornerShade[3] * d;
    lit.block[k] = Math.max(glow, cornerBlock[0] * a + cornerBlock[1] * b + cornerBlock[2] * c + cornerBlock[3] * d);
    lit.sky[k] = Math.max(glow, cornerSky[0] * a + cornerSky[1] * b + cornerSky[2] * c + cornerSky[3] * d);
    if (tones) for (let j = 0; j < 3; j++) lit.tone[k][j] = cornerTone[0][j] * a + cornerTone[1][j] * b + cornerTone[2][j] * c + cornerTone[3][j] * d;
  }
}

/**
 * Light and shade at each corner of a quad, as the game's smooth lighting has it: a face on the outside of its block
 * is lit by the cells in front of it, one further in by the cells beside its own.
 */
export function quadLight(quad: Quad, x: number, y: number, z: number, grid: LightGrid): CornerLight[] {
  lightQuad(quad, shapeOf(quad), x, y, z, grid);
  return [0, 1, 2, 3].map((k) => ({ shade: lit.shade[k], block: lit.block[k], sky: lit.sky[k], tone: lit.toned ? [...lit.tone[k]] : undefined }));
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

/** Corners in the order they are drawn: two triangles, split along one diagonal or the other. */
const SPLIT = [0, 1, 2, 0, 2, 3];
const FLIPPED_SPLIT = [0, 1, 3, 1, 2, 3];

function longer<T extends Float32Array | Uint8Array | Uint16Array>(list: T, length: number): T {
  const next = new (list.constructor as new (length: number) => T)(length);
  next.set(list);
  return next;
}

/** The corners drawn so far, in lists that are made longer as they fill up. */
class Corners {
  count = 0;
  private room = 4096;
  positions = new Float32Array(this.room * 3);
  uvs = new Float32Array(this.room * 2);
  colors = new Float32Array(this.room * 3);
  lights = new Float32Array(this.room * 2);
  surfaces = new Uint8Array(this.room * 2);
  tones = new Uint8Array(this.room * 4);
  cells: Uint16Array | null;

  constructor(apart: boolean) {
    this.cells = apart ? new Uint16Array(this.room * 3) : null;
  }

  /** Make room for this many more corners. */
  fit(more: number): void {
    if (this.count + more <= this.room) return;
    while (this.count + more > this.room) this.room *= 2;
    this.positions = longer(this.positions, this.room * 3);
    this.uvs = longer(this.uvs, this.room * 2);
    this.colors = longer(this.colors, this.room * 3);
    this.lights = longer(this.lights, this.room * 2);
    this.surfaces = longer(this.surfaces, this.room * 2);
    this.tones = longer(this.tones, this.room * 4);
    if (this.cells) this.cells = longer(this.cells, this.room * 3);
  }
}

/** Two lists end to end, each as far as it was filled. */
function joined<T extends Float32Array | Uint8Array | Uint16Array>(first: T, second: T, filled: number, also: number): T {
  const all = new (first.constructor as new (length: number) => T)(filled + also);
  all.set(first.subarray(0, filled));
  all.set(second.subarray(0, also), filled);
  return all;
}

/** What is the same for every block of one state in a build, so it is looked up once and not for each block and each of its neighbours. */
type Kind = {
  baked: BakedState | undefined;
  base: string;
  /** Air and the like: nothing is drawn, and nothing next to it is covered. */
  empty: boolean;
  opaque: boolean;
  selfCulling: boolean;
  clear: boolean;
  /** Light it gives off or seems to, 0 to 15. */
  own: number;
  /** `WATER`, `GLASS`, a glow of its own (see `EMBER`) or 0. */
  made: number;
  /** The wind moves corners above this height in the block. */
  swaysFrom: number;
  /** 0 to 255, from matt to mirror. */
  gloss: number;
};

function kindOf(state: string, assets: McAssets, empty: Set<string>): Kind {
  const baked = assets.states[state];
  const base = baseName(state);
  const clear = TRANSLUCENT.test(base);
  const finish = finishOf(base);
  return {
    baked,
    base,
    empty: empty.has(base),
    opaque: !!baked?.opaque,
    selfCulling: SELF_CULLING.test(base),
    clear,
    own: Math.max(lightNumbers(state, assets)[0], finish.glow),
    made: base === "minecraft:water" ? WATER : clear ? GLASS : finish.kind,
    swaysFrom: finish.sways === "whole" || (finish.sways && state.includes("half=upper")) ? -Infinity : finish.sways ? 0.4 : Infinity,
    gloss: finish.gloss,
  };
}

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
  const opaque = new Corners(apart);
  const glass = new Corners(apart);
  const grid = given ?? spreadLight(width, height, length, blocks, palette, assets, hidden);
  const kinds = palette.map((state) => kindOf(state, assets, empty));
  const air = kindOf("minecraft:air", assets, empty);
  const layer = width * length;
  let [minX, minY, minZ] = [Infinity, Infinity, Infinity];
  let [maxX, maxY, maxZ] = [-Infinity, -Infinity, -Infinity];

  /** Whether the face of `kind` at x, y, z looking along `face` has something to be seen from: nothing there, or something clear. */
  const open = (face: string | undefined, kind: Kind, x: number, y: number, z: number): boolean => {
    const delta = face === undefined ? undefined : CULL_DELTA[face];
    if (!delta) return true;
    const nx = x + delta[0];
    const ny = y + delta[1];
    const nz = z + delta[2];
    if (nx < 0 || ny < 0 || nz < 0 || nx >= width || ny >= height || nz >= length) return true;
    const neighbor = kinds[blocks[nx + nz * width + ny * layer]] ?? air;
    if (hidden?.(nx, ny, nz) || neighbor.empty) return true;
    if (neighbor.opaque) return false;
    return !(neighbor.selfCulling && neighbor.base === kind.base);
  };

  const toneOfGrid = grid.tone;
  const draw = (out: Corners, quad: Quad, kind: Kind, x: number, y: number, z: number): void => {
    const covered = !!quad.cull && !open(quad.cull, kind, x, y, z);
    if (covered && (!apart || kind.clear)) return;
    const shape = shapeOf(quad);
    const verts = shape.lifted;
    const tint = quad.tint;
    const tr = tint[0];
    const tg = tint[1];
    const tb = tint[2];
    if (covered) {
      lit.toned = false;
      lit.shade.fill(OPEN_AIR.shade);
      lit.block.fill(OPEN_AIR.block);
      lit.sky.fill(OPEN_AIR.sky);
    } else lightQuad(quad, shape, x, y, z, grid);
    // Split along the brighter diagonal so the shading doesn't show a crease.
    const bright0 = lit.shade[0] * (1 + lit.block[0] + lit.sky[0]);
    const bright1 = lit.shade[1] * (1 + lit.block[1] + lit.sky[1]);
    const bright2 = lit.shade[2] * (1 + lit.block[2] + lit.sky[2]);
    const bright3 = lit.shade[3] * (1 + lit.block[3] + lit.sky[3]);
    const order = bright0 + bright2 < bright1 + bright3 ? FLIPPED_SPLIT : SPLIT;
    const surface = Math.max(kind.own, quad.glow ?? 0);
    out.fit(6);
    const { positions, uvs, colors, lights, surfaces, tones, cells } = out;
    for (let i = 0; i < 6; i++) {
      const k = order[i];
      const at = out.count++;
      const vert = verts[k];
      const px = vert[0] + x;
      const py = vert[1] + y;
      const pz = vert[2] + z;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;
      positions[at * 3] = px;
      positions[at * 3 + 1] = py;
      positions[at * 3 + 2] = pz;
      if (cells) {
        cells[at * 3] = x;
        cells[at * 3 + 1] = y;
        cells[at * 3 + 2] = z;
      }
      const uv = quad.uvs[k];
      uvs[at * 2] = uv[0];
      uvs[at * 2 + 1] = uv[1];
      const light = quad.shade * lit.shade[k];
      colors[at * 3] = tr * light;
      colors[at * 3 + 1] = tg * light;
      colors[at * 3 + 2] = tb * light;
      lights[at * 2] = lit.block[k];
      lights[at * 2 + 1] = lit.sky[k];
      surfaces[at * 2] = surface;
      surfaces[at * 2 + 1] = vert[1] > kind.swaysFrom ? kind.made + SWAY : kind.made;
      const tone = lit.toned ? lit.tone[k] : toneOfGrid;
      tones[at * 4] = tone[0];
      tones[at * 4 + 1] = tone[1];
      tones[at * 4 + 2] = tone[2];
      tones[at * 4 + 3] = kind.gloss;
    }
  };

  for (let z = 0; z < length; z++) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = blocks[x + z * width + y * layer];
        const kind = kinds[index] ?? air;
        if (hidden?.(x, y, z) || kind.empty || !kind.baked) continue;
        const out = kind.clear ? glass : opaque;
        const quads = kind.baked.quads;
        for (let i = 0; i < quads.length; i++) draw(out, quads[i], kind, x, y, z);
        const cap = hidden && halfCap(palette[index], kind.baked);
        if (cap) {
          const [dx, dy, dz] = CULL_DELTA[cap.cull!];
          if (hidden(x + dx, y + dy, z + dz)) draw(out, cap, kind, x, y, z);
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
      opaque.fit(6);
      for (const k of SPLIT) {
        const at = opaque.count++;
        const [px, py, pz] = [quad.verts[k][0] + stand.x - 0.5, quad.verts[k][1] + stand.y, quad.verts[k][2] + stand.z - 0.5];
        minX = Math.min(minX, px);
        maxX = Math.max(maxX, px);
        minY = Math.min(minY, py);
        maxY = Math.max(maxY, py);
        minZ = Math.min(minZ, pz);
        maxZ = Math.max(maxZ, pz);
        opaque.positions.set([px, py, pz], at * 3);
        opaque.cells?.set([Math.floor(stand.x), Math.floor(stand.y), Math.floor(stand.z)], at * 3);
        opaque.uvs.set(quad.uvs[k], at * 2);
        opaque.colors.set([quad.tint[0] * quad.shade, quad.tint[1] * quad.shade, quad.tint[2] * quad.shade], at * 3);
        opaque.lights.set([Math.max(block, glow), Math.max(sky, glow)], at * 2);
        opaque.surfaces.set([glow, 0], at * 2);
        opaque.tones.set([tone[0], tone[1], tone[2], 0], at * 4);
      }
    }
  }

  const [solidCount, clearCount] = [opaque.count, glass.count];
  if (solidCount + clearCount === 0) {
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
      radius: 0,
    };
  }

  const min: [number, number, number] = [minX, minY, minZ];
  const max: [number, number, number] = [maxX, maxY, maxZ];
  const center: [number, number, number] = [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2];
  const extent = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) || 1;
  let farthest = 0;
  for (const [corners, count] of [[opaque.positions, solidCount], [glass.positions, clearCount]] as const) {
    for (let i = 0; i < count * 3; i += 3) {
      const [x, y, z] = [corners[i] - center[0], corners[i + 1] - center[1], corners[i + 2] - center[2]];
      const far = x * x + y * y + z * z;
      if (far > farthest) farthest = far;
    }
  }
  return {
    positions: joined(opaque.positions, glass.positions, solidCount * 3, clearCount * 3),
    uvs: joined(opaque.uvs, glass.uvs, solidCount * 2, clearCount * 2),
    colors: joined(opaque.colors, glass.colors, solidCount * 3, clearCount * 3),
    lights: joined(opaque.lights, glass.lights, solidCount * 2, clearCount * 2),
    surfaces: joined(opaque.surfaces, glass.surfaces, solidCount * 2, clearCount * 2),
    tones: joined(opaque.tones, glass.tones, solidCount * 4, clearCount * 4),
    grid,
    opaqueVertices: solidCount,
    ...(opaque.cells && glass.cells && { cells: joined(opaque.cells, glass.cells, solidCount * 3, clearCount * 3) }),
    center,
    min,
    max,
    extent,
    radius: Math.sqrt(farthest),
  };
}
