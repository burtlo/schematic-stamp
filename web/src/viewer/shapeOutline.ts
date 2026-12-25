import type { Aabb, Vec3 } from "./blockBounds";

/** A highlighted block: where it is, the box around its model (0 to 1), and its kind. Only blocks of one kind join up. */
export type OutlineBox = { x: number; y: number; z: number; box: Aabb; kind: string };

/** Boxes are rounded to this many steps per block, so models that nearly touch count as touching. */
const STEPS = 32;
/** Thinnest a box may be, in steps: dust and rails are almost flat. */
const THINNEST = 2;

const SIDES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

type Cell = { min: Vec3; max: Vec3; full: boolean; kind: string };

/**
 * The edges of the shapes that touching boxes make together, as packed line pairs: nothing is drawn where one
 * block carries on into the next. Lines sit `pad` outside the surface.
 */
export function shapeEdges(boxes: OutlineBox[], pad = 0): number[] {
  const cells = new Map<number, Cell>();
  // One step of room on the low side for the neighbours of a block at 0; builds are far smaller than this.
  const key = (x: number, y: number, z: number) => ((y + 1) * 65536 + z + 1) * 65536 + x + 1;
  for (const { x, y, z, box, kind } of boxes) {
    const at: Vec3 = [x, y, z];
    const min = box.min.map((v, i) => (at[i] * STEPS) + Math.round(v * STEPS)) as Vec3;
    const max = box.max.map((v, i) => Math.max(min[i] + THINNEST, at[i] * STEPS + Math.round(v * STEPS))) as Vec3;
    const full = min.every((v, i) => v <= at[i] * STEPS) && max.every((v, i) => v >= (at[i] + 1) * STEPS);
    cells.set(key(x, y, z), { min, max, full, kind });
  }

  /** Lines by the edge they lie on, as [from, to] in steps, with the way out of the shape along the other two axes. */
  const lines = new Map<string, { axis: number; at: [number, number]; out: [number, number]; parts: Map<number, number> }>();
  /** Edges looked at already, for each kind; most are shared by two or four blocks. */
  const seen = new Map<string, Set<number>>();
  // A model may reach a little below 0, hence the 64.
  const edgeId = (axis: number, atU: number, atV: number, from: number) =>
    (((atU + 64) * 65536 + atV + 64) * 65536 + from + 64) * 3 + axis;

  for (const { x, y, z } of boxes) {
    const cell = cells.get(key(x, y, z))!;
    // Buried: any edge here belongs to a neighbour as well.
    if (cell.full && SIDES.every(([dx, dy, dz]) => {
      const other = cells.get(key(x + dx, y + dy, z + dz));
      return other?.full && other.kind === cell.kind;
    })) continue;
    let drawn = seen.get(cell.kind);
    if (!drawn) seen.set(cell.kind, (drawn = new Set()));
    const near: Cell[] = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const other = cells.get(key(x + dx, y + dy, z + dz));
          if (other?.kind === cell.kind) near.push(other);
        }
      }
    }
    const partial = near.filter((other) => !other.full);
    const filled = ([px, py, pz]: Vec3) => {
      const there = cells.get(key(Math.floor(px / STEPS), Math.floor(py / STEPS), Math.floor(pz / STEPS)));
      if (there?.full && there.kind === cell.kind) return true;
      return partial.some(({ min, max }) => px > min[0] && px < max[0] && py > min[1] && py < max[1] && pz > min[2] && pz < max[2]);
    };

    for (let axis = 0; axis < 3; axis++) {
      const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
      const [low, high] = [cell.min[axis], cell.max[axis]];
      const inside = partial.flatMap((other) => [other.min[axis], other.max[axis]]).filter((n) => n > low && n < high);
      const cuts = inside.length ? [low, ...[...new Set(inside)].sort((a, b) => a - b), high] : [low, high];
      for (const atU of [cell.min[u], cell.max[u]]) {
        for (const atV of [cell.min[v], cell.max[v]]) {
          for (let i = 0; i + 1 < cuts.length; i++) {
            const [from, to] = [cuts[i], cuts[i + 1]];
            const id = edgeId(axis, atU, atV, from);
            if (drawn.has(id)) continue;
            drawn.add(id);
            const quarter = (su: number, sv: number) => {
              const p: Vec3 = [0, 0, 0];
              p[axis] = (from + to) / 2;
              p[u] = atU + su / 2;
              p[v] = atV + sv / 2;
              return Number(filled(p));
            };
            const [mm, mp, pm, pp] = [quarter(-1, -1), quarter(-1, 1), quarter(1, -1), quarter(1, 1)];
            const count = mm + mp + pm + pp;
            // All or none filled, or a flat face: no edge. Two across from each other is one.
            if (count === 0 || count === 4 || (count === 2 && mm !== pp)) continue;
            const out: [number, number] = [Math.sign(mm + mp - pm - pp), Math.sign(mm + pm - mp - pp)];
            const line = `${cell.kind}|${axis}|${atU}|${atV}|${out}`;
            const entry = lines.get(line) ?? { axis, at: [atU, atV], out, parts: new Map() };
            entry.parts.set(from, to);
            lines.set(line, entry);
          }
        }
      }
    }
  }

  /** Which way each corner moves to sit outside the shape, from the lines meeting there. */
  const corners = new Map<string, Vec3>();
  const runs: [Vec3, Vec3, string][] = [];
  for (const [name, { axis, at, out, parts }] of lines) {
    const kind = name.slice(0, name.indexOf("|"));
    const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
    const starts = [...parts.keys()].sort((a, b) => a - b);
    for (let i = 0; i < starts.length; i++) {
      const from = starts[i];
      let to = parts.get(from)!;
      while (starts[i + 1] === to) to = parts.get(starts[++i])!;
      const ends = [from, to].map((n) => {
        const p: Vec3 = [0, 0, 0];
        p[axis] = n;
        p[u] = at[0];
        p[v] = at[1];
        const corner = `${kind}|${p}`;
        const move = corners.get(corner) ?? ([0, 0, 0] as Vec3);
        move[u] ||= out[0];
        move[v] ||= out[1];
        corners.set(corner, move);
        return p;
      });
      runs.push([ends[0], ends[1], kind]);
    }
  }
  const positions: number[] = [];
  for (const [a, b, kind] of runs) {
    for (const p of [a, b]) {
      const move = corners.get(`${kind}|${p}`)!;
      for (let i = 0; i < 3; i++) positions.push(p[i] / STEPS + move[i] * pad);
    }
  }
  return positions;
}
