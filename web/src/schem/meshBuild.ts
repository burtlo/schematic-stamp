export type Quad = {
  verts: number[][];
  uvs: number[][];
  shade: number;
  tint: number[];
  cull?: string;
};

export type BakedState = {
  opaque: boolean;
  quads: Quad[];
};

export type McAssets = {
  empty: string[];
  atlas: string;
  packName?: string;
  states: Record<string, BakedState>;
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
  colors: Float32Array;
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
const SELF_CULLING = /^minecraft:(water|ice|frosted_ice|slime_block|honey_block|glass|tinted_glass|[a-z_]+_stained_glass)$/;

/** Brightness of a face corner by how many of its three outside neighbours are solid (Minecraft's smooth lighting). */
export const AO_LEVELS = [0.58, 0.72, 0.86, 1];

/** Corner shade from the two edge neighbours and the diagonal one: 3 = open, 0 = boxed in. */
export function aoLevel(side1: boolean, side2: boolean, corner: boolean): number {
  if (side1 && side2) return 0;
  return 3 - Number(side1) - Number(side2) - Number(corner);
}

/**
 * Per-corner ambient occlusion for a quad on the outside of its block, or null when the quad is
 * slanted or inset (torches, slab tops, panes), which keep flat shading.
 */
function quadOcclusion(
  verts: number[][],
  x: number,
  y: number,
  z: number,
  solidAt: (x: number, y: number, z: number) => boolean,
): number[] | null {
  const [a, b, c] = verts;
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const len = Math.hypot(n[0], n[1], n[2]);
  if (len === 0) return null;
  const axis = [0, 1, 2].find((i) => Math.abs(n[i]) / len > 0.999);
  if (axis === undefined) return null;
  const plane = a[axis];
  const out = plane >= 0.999 ? 1 : plane <= 0.001 ? -1 : 0;
  if (out === 0 || Math.sign(n[axis]) !== out) return null;
  const [t1, t2] = [0, 1, 2].filter((i) => i !== axis);
  const base = [x, y, z];
  base[axis] += out;
  const solid = (d1: number, d2: number) => {
    const p = base.slice();
    p[t1] += d1;
    p[t2] += d2;
    return solidAt(p[0], p[1], p[2]);
  };
  return verts.map((v) => {
    const s1 = v[t1] < 0.5 ? -1 : 1;
    const s2 = v[t2] < 0.5 ? -1 : 1;
    return AO_LEVELS[aoLevel(solid(s1, 0), solid(0, s2), solid(s1, s2))];
  });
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
const TRANSLUCENT = /(?:^|[:_])(?:glass|glass_pane)$|^(?:minecraft:)?(?:ice|frosted_ice|slime_block|honey_block|nether_portal|water)$/;

export function buildSchematicMesh(
  width: number,
  height: number,
  length: number,
  blocks: Uint16Array,
  palette: string[],
  assets: McAssets,
  hidden?: VoxelHidden,
): MeshArrays {
  const empty = new Set(assets.empty);
  const opaque = { positions: [] as number[], uvs: [] as number[], colors: [] as number[] };
  const glass = { positions: [] as number[], uvs: [] as number[], colors: [] as number[] };
  const lifted = new Map<Quad, number[][]>();
  const stateAt = (x: number, y: number, z: number): string =>
    palette[blocks[idxXyz(x, y, z, width, length)]] ?? "minecraft:air";
  const solidAt = (x: number, y: number, z: number): boolean => {
    if (x < 0 || y < 0 || z < 0 || x >= width || y >= height || z >= length) return false;
    const state = stateAt(x, y, z);
    if (isEmpty(state, empty, x, y, z, hidden)) return false;
    return assets.states[state]?.opaque ?? false;
  };

  for (let z = 0; z < length; z++) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const state = stateAt(x, y, z);
        if (isEmpty(state, empty, x, y, z, hidden)) continue;
        const baked = assets.states[state];
        if (!baked) continue;
        const block = state.split("[", 1)[0];
        const { positions, uvs, colors } = TRANSLUCENT.test(block) ? glass : opaque;
        for (const quad of baked.quads) {
          if (quad.cull && !neighborOk(quad.cull, x, y, z, width, height, length, stateAt, assets, empty, hidden)) {
            continue;
          }
          let verts = lifted.get(quad);
          if (!verts) lifted.set(quad, (verts = liftedVerts(quad.verts)));
          const [tr, tg, tb] = quad.tint;
          const ao = quad.verts.length === 4 ? quadOcclusion(quad.verts, x, y, z, solidAt) : null;
          // Split along the brighter diagonal so the shading doesn't show a crease.
          const flip = ao !== null && ao[0] + ao[2] < ao[1] + ao[3];
          for (const [a, b, c] of flip ? FLIPPED_TRIANGLES : TRIANGLES) {
            for (const k of [a, b, c]) {
              const [px, py, pz] = verts[k];
              const light = quad.shade * (ao ? ao[k] : 1);
              positions.push(px + x, py + y, pz + z);
              uvs.push(quad.uvs[k][0], quad.uvs[k][1]);
              colors.push(tr * light, tg * light, tb * light);
            }
          }
        }
      }
    }
  }

  const positions = opaque.positions.concat(glass.positions);
  if (positions.length === 0) {
    return {
      positions: new Float32Array(),
      uvs: new Float32Array(),
      colors: new Float32Array(),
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
    opaqueVertices: opaque.positions.length / 3,
    center,
    min,
    max,
    extent,
  };
}
