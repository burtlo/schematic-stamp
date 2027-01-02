/**
 * Minecraft's light, worked out for one build standing on open ground: block light spreading from lanterns and the
 * like, and sky light falling in from above and from the sides.
 */
import { lampTone, WARM, type Tone } from "./lampColors";
import { baseName, idxXyz, type McAssets, type VoxelHidden } from "./meshBuild";

/** Light given off, light lost passing through, darkens corners, quarters of faces that stop light, always bright. */
export type LightNumbers = [glow: number, dim: number, dark: number, faces: number, bright: number];

const CLEAR: LightNumbers = [0, 0, 0, 0, 0];
const SOLID: LightNumbers = [0, 15, 1, 0, 0];
const FULL = 15;

export type LightGrid = {
  /** Block light, 0 to 15, for the build and one cell around it: see `cell`. */
  block: Uint8Array;
  sky: Uint8Array;
  /** 1 where a block darkens the corners beside it. */
  dark: Uint8Array;
  /** 1 where a block gives off light: its own faces have no corner shading. */
  lamp: Uint8Array;
  /** 1 where a block lets no light through. */
  solid: Uint8Array;
  /** Color of the block light in each cell, three numbers from 0 to 255; null when it is `tone` everywhere. */
  tones: Uint8Array | null;
  tone: Tone;
  width: number;
  height: number;
  length: number;
  /** Where a cell is stored; each coordinate runs from -1 to the size of the build. */
  cell: (x: number, y: number, z: number) => number;
  /** From a cell to the next one along x, y and z. */
  steps: [number, number, number];
};

export function lightNumbers(state: string, assets: McAssets): LightNumbers {
  const baked = assets.states[state];
  return baked?.light ?? (baked?.opaque ? SOLID : CLEAR);
}

/** Where the light of a cell is stored in a grid for a build this wide and long. */
export function lightCell(width: number, length: number): LightGrid["cell"] {
  const w = width + 2;
  const layer = w * (length + 2);
  return (x, y, z) => x + 1 + (z + 1) * w + (y + 1) * layer;
}

/** Work out the light in every cell. Hidden blocks count as air, so light shines into a build that is cut open. */
export function spreadLight(
  width: number,
  height: number,
  length: number,
  blocks: Uint16Array,
  palette: string[],
  assets: McAssets,
  hidden?: VoxelHidden,
): LightGrid {
  const [w, h, l] = [width + 2, height + 2, length + 2];
  const layer = w * l;
  const count = layer * h;
  const cell = lightCell(width, length);
  const block = new Uint8Array(count);
  const sky = new Uint8Array(count);
  const dark = new Uint8Array(count);
  const lamp = new Uint8Array(count);
  const solid = new Uint8Array(count);
  const dim = new Uint8Array(count);
  const faces = new Uint32Array(count);

  const empty = new Set(assets.empty);
  const numbers = palette.map((state) => (empty.has(baseName(state)) ? CLEAR : lightNumbers(state, assets)));
  // The ground under the build.
  dim.fill(FULL, 0, layer);
  dark.fill(1, 0, layer);
  solid.fill(1, 0, layer);
  const always: number[] = [];
  const sources: number[] = [];
  const lamps = new Map<Tone, { at: number; level: number }[]>();
  const colors = palette.map((state) => lampTone(baseName(state)));
  for (let y = 0; y < height; y++) {
    for (let z = 0; z < length; z++) {
      for (let x = 0; x < width; x++) {
        const index = blocks[idxXyz(x, y, z, width, length)];
        const found = numbers[index] ?? CLEAR;
        if (found === CLEAR || hidden?.(x, y, z)) continue;
        const at = cell(x, y, z);
        [block[at], dim[at], dark[at], faces[at]] = found;
        solid[at] = Number(found[1] >= FULL);
        lamp[at] = Number(found[0] > 0);
        if (found[0]) {
          sources.push(at);
          const same = lamps.get(colors[index]);
          if (same) same.push({ at, level: found[0] });
          else lamps.set(colors[index], [{ at, level: found[0] }]);
        }
        if (found[4]) always.push(at);
      }
    }
  }

  // Down, up, north, south, west, east: in pairs, so the face opposite `side` is `side ^ 1`.
  const steps = [-layer, layer, -w, w, -1, 1];
  const leaves = (at: number, side: number): boolean => {
    const x = at % w;
    const z = Math.floor(at / w) % l;
    if (side === 0) return at < layer;
    if (side === 1) return at >= count - layer;
    if (side === 2) return z === 0;
    if (side === 3) return z === l - 1;
    return side === 4 ? x === 0 : x === w - 1;
  };
  const shut = (from: number, to: number, side: number): boolean =>
    (faces[from] | faces[to]) !== 0 && (((faces[from] >>> (side * 4)) | (faces[to] >>> ((side ^ 1) * 4))) & 15) === 15;

  /** Pass light on from every cell in `queue`, losing at least one level each step. */
  const spread = (light: Uint8Array, queue: number[]): void => {
    for (let head = 0; head < queue.length; head++) {
      const from = queue[head];
      const level = light[from];
      if (level < 2) continue;
      for (let side = 0; side < 6; side++) {
        const to = from + steps[side];
        if (light[to] >= level - 1 || leaves(from, side)) continue;
        const next = level - Math.max(1, dim[to]);
        if (next <= light[to] || shut(from, to, side)) continue;
        light[to] = next;
        queue.push(to);
      }
    }
  };
  // Brightest first, so few cells are visited twice.
  spread(block, sources.sort((a, b) => block[b] - block[a]));

  let tones: Uint8Array | null = null;
  if (lamps.size > 1) {
    // Each color by itself, then mixed by how strongly it reaches a cell.
    tones = new Uint8Array(count * 3);
    const strength = new Float32Array(count);
    const mixed = new Float32Array(count * 3);
    for (const [color, group] of lamps) {
      const reached = new Uint8Array(count);
      for (const { at, level } of group) reached[at] = level;
      spread(reached, group.sort((a, b) => b.level - a.level).map(({ at }) => at));
      for (let at = 0; at < count; at++) {
        if (!reached[at]) continue;
        const part = reached[at] * reached[at];
        strength[at] += part;
        for (let k = 0; k < 3; k++) mixed[at * 3 + k] += color[k] * part;
      }
    }
    for (let at = 0; at < count; at++) for (let k = 0; k < 3; k++) tones[at * 3 + k] = strength[at] ? mixed[at * 3 + k] / strength[at] : WARM[k];
  }

  const open: number[] = [];
  for (let column = 0; column < layer; column++) {
    let above = column + count - layer;
    sky[above] = FULL;
    for (let at = above - layer; at >= 0 && !dim[at] && !shut(above, at, 0); at -= layer) {
      sky[at] = FULL;
      above = at;
    }
  }
  for (let at = 0; at < count; at++) {
    if (sky[at] === FULL && steps.some((step, side) => !leaves(at, side) && sky[at + step] < FULL)) open.push(at);
  }
  spread(sky, open);
  for (const at of always) block[at] = sky[at] = FULL;
  return { block, sky, dark, lamp, solid, tones, tone: lamps.keys().next().value ?? WARM, width, height, length, cell, steps: [1, layer, w] };
}

/** How far block light reaches over the ground around a build. */
export const GROUND_REACH = 14;

/**
 * Light on the ground in and around a build, as red (block) and green (sky) from 0 to 255, seen from above with x to
 * the right and z down. Cells under a solid block take their brightest neighbour, so walls have no dark rim.
 */
export function groundLight(grid: LightGrid): { data: Uint8Array<ArrayBuffer>; colors: Uint8Array<ArrayBuffer>; width: number; length: number } {
  const { width, length, cell } = grid;
  const [w, l] = [width + 2 * GROUND_REACH, length + 2 * GROUND_REACH];
  const data = new Uint8Array(w * l * 4);
  const colors = new Uint8Array(w * l * 4);
  const levels = new Int8Array(w * l * 2);
  const inside = (x: number, z: number) => x >= -1 && z >= -1 && x <= width && z <= length;
  const each = (visit: (x: number, z: number, at: number) => void) => {
    for (let z = 0; z < l; z++) for (let x = 0; x < w; x++) visit(x - GROUND_REACH, z - GROUND_REACH, (x + z * w) * 2);
  };
  each((x, z, at) => {
    if (inside(x, z)) {
      const from = cell(x, 0, z);
      levels[at] = grid.solid[from] ? -1 : grid.block[from];
      levels[at + 1] = grid.solid[from] ? -1 : grid.sky[from];
      return;
    }
    // Out here nothing is in the way: what reaches the edge of the build fades by one each block.
    const nearX = Math.min(Math.max(x, -1), width);
    const nearZ = Math.min(Math.max(z, -1), length);
    levels[at] = Math.max(0, grid.block[cell(nearX, 0, nearZ)] - Math.abs(x - nearX) - Math.abs(z - nearZ));
    levels[at + 1] = FULL;
  });
  each((x, z, at) => {
    const out = at * 2;
    const from = cell(Math.min(Math.max(x, -1), width), 0, Math.min(Math.max(z, -1), length)) * 3;
    for (let k = 0; k < 3; k++) colors[out + k] = grid.tones ? grid.tones[from + k] : grid.tone[k];
    colors[out + 3] = 255;
    for (const k of [0, 1]) {
      let level = levels[at + k];
      if (level < 0) {
        level = 0;
        for (const step of [-2, 2, -2 * w, 2 * w]) level = Math.max(level, levels[at + step + k] ?? 0);
      }
      data[out + k] = level * 17;
    }
    data[out + 3] = 255;
  });
  return { data, colors, width: w, length: l };
}
