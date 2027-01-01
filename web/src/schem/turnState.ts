/** Blocks and what stands among them in quarter turns, clockwise as seen from above: south, west, north, east. */
import type { Stand } from "./armorStand";
import type { BakedState, Quad } from "./meshBuild";

const NEXT: Record<string, string> = { south: "west", west: "north", north: "east", east: "south" };
const WAY = /south|west|north|east/g;
/** Rail shapes name their ends in this order. */
const RAILS: Record<string, string> = { east_west: "east_west", west_east: "east_west", south_north: "north_south", west_south: "south_west", east_south: "south_east", west_north: "north_west", east_north: "north_east" };

/** A place in a box this long, after one turn; the box is as wide then as it was long. */
export const turnedPlace = (x: number, z: number, length: number): [number, number] => [length - 1 - z, x];

function turnOnce(state: string): string {
  const open = state.indexOf("[");
  if (open < 0) return state;
  // Of the block kinds, only these entities turn in eighths; signs, banners and heads do in sixteenths.
  const eighths = /^minecraft:(armor_stand|tropical_fish|bee|sheep|([a-z]+_)?minecart|[a-z_]+_boat)\b/.test(state);
  const props = state.slice(open + 1, -1).split(",").map((part) => part.split("=") as [string, string]);
  const had = new Map(props);
  // An item in a frame lying flat turns with it, in eighths; seen from below, the other way.
  const lies = /^minecraft:(glow_)?item_frame\b/.test(state) ? { up: 2, down: 6 }[had.get("facing") ?? ""] : undefined;
  if (lies) {
    const turn = (Number(had.get("turn") ?? 0) + lies) % 8;
    return `${state.slice(0, open)}[${[...props.filter(([key]) => key !== "turn"), ...(turn ? [["turn", turn]] : [])].map(([key, value]) => `${key}=${value}`).join(",")}]`;
  }
  return `${state.slice(0, open)}[${props
    .map(([key, value]) => {
      const from = Object.keys(NEXT).find((side) => NEXT[side] === key);
      // What was on the side that now looks this way.
      if (from) return [key, had.get(from) ?? value];
      if (key === "axis" && value !== "y") return [key, value === "x" ? "z" : "x"];
      if (key === "rotation") return [key, String((Number(value) + (eighths ? 2 : 4)) % (eighths ? 8 : 16))];
      if (key === "rope") {
        const [x, y, z] = value.split(":").map(Number);
        return [key, [-z || 0, y, x].join(":")];
      }
      if (key === "facing" || key === "uphill" || key === "orientation" || key === "shape") {
        const turned = value.replace(WAY, (side) => NEXT[side]);
        return [key, key === "shape" ? RAILS[turned] ?? turned : turned];
      }
      return [key, value];
    })
    .map(([key, value]) => `${key}=${value}`)
    .join(",")}]`;
}

export function turnState(state: string, turns: number): string {
  for (let i = 0; i < (turns & 3); i++) state = turnOnce(state);
  return state;
}

/** A stand in a box this wide and long, after some turns. */
export function turnStand(stand: Stand, width: number, length: number, turns: number): Stand {
  let { x, z } = stand;
  for (let i = 0; i < (turns & 3); i++) {
    [x, z] = [length - z, x];
    [width, length] = [length, width];
  }
  return { x, y: stand.y, z, state: turnState(stand.state, turns) };
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-3;

/** The drawing of a block, turned: for one whose turned state has no drawing of its own. */
export function turnModel(model: BakedState, turns: number): BakedState {
  const turn = (quad: Quad): Quad => {
    const verts = quad.verts.map(([x, y, z]) => [1 - z, y, x]);
    const upright = near(verts[0][1], verts[1][1]) && near(verts[1][1], verts[2][1]) ? false : [0, 2].some((axis) => verts.every((v) => near(v[axis], verts[0][axis])));
    // Faces to the east and west are drawn darker than those to the north and south.
    const shade = !upright ? quad.shade : near(quad.shade, 0.8) ? 0.6 : near(quad.shade, 0.6) ? 0.8 : quad.shade;
    return { ...quad, verts, shade, ...(quad.cull && { cull: NEXT[quad.cull] ?? quad.cull }) };
  };
  let { quads } = model;
  for (let i = 0; i < (turns & 3); i++) quads = quads.map(turn);
  return { ...model, quads };
}
