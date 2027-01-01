/**
 * Looking into a house: everything above one floor is lifted off, block by block, and the walls between the viewer and
 * its rooms go down to the height of a table, others dropping into place again as the view turns. Floors higher up have
 * their name in the air, and an outline while that is pointed at. Windows and doors have a frame of light. floors.ts finds out what is where.
 */
import * as THREE from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import type { Ghost, PieceMark } from "../furnishing";
import { spreadLight, type LightGrid } from "../schem/light";
import { buildSchematicMesh, idxXyz, type McAssets, type MeshArrays, type VoxelHidden } from "../schem/meshBuild";
import { gameLit, LAND, POP, POUR } from "./daylight";
import { CORNERS, SIDES, spaceAt, type FloorPlan, type Opening, type Space } from "./floors";
import { sheetGrid, TITLE, type SheetGrid } from "./floorSheets";
import { roomOwners } from "./rooms";
import { reducedMotion } from "./panelMotion";
import { geometryFromArrays, lightGround, type LoadedSchematic } from "./schematicMesh";

/** What becomes of a block: drawn as it is, lifted off, or part of a wall that sinks for some directions (the rest of the bits). */
const SHOWN = 0;
const LIFTED = 0xffff;
/** Sinks only on a plan. */
const PLAN_ONLY = 0x100;

/** How long blocks take to drop into place, and to go, and how high they come from. */
const WALL = { drops: 460, goes: 320, height: 1.6 };
const UPPER = { drops: 950, goes: 700, height: 5 };
/** The roof is this far off before walls start to go. */
const ROOF_FIRST = 0.35;
/** The longest step in time between two pictures, so that a slow one holds a move up instead of jumping ahead. */
const LONGEST_STEP = 34;
/** How squarely the viewer faces a side for its walls to sink; a little less to keep them down. */
const FACING = { sinks: 0.38, rises: 0.28 };
const FRAME: Record<Opening["kind"], number> = { window: 0x9fdcff, door: 0xffc861 };
const CAP = 0x20263f;
/** The key beside a plan, in blocks for a house of the usual size, and how far off it lies. */
const KEY = { width: 16, length: 2, away: 1.2, usual: 26 };
/** Clear stretches of floor on a plan, told apart by these. */
/** Of spaces and rooms on a plan. */
export const SPACE_COLORS = [0x7fc8ff, 0xffc27a, 0x9be39b, 0xe5a5ff, 0xff9c94, 0x7fe3d6];
/** On a plan these would hide the floor. */
const CLUTTER = /_trapdoor(\[|$)/;
/** What hangs on a wall and goes with it. */
const HUNG = /_trapdoor\[.*open=true|wall_(torch|sign|banner|hanging_sign|fan)|_wall_(sign|banner|fan)/;

/** Another floor, to be shown by its outline: `at` is its number among all floors. */
export type UpperFloor = { plan: FloorPlan; name: string; at: number };

export type InsideView = {
  active: () => boolean;
  /** Look at a floor, or with null at the whole house again. Call `draw` after. */
  set: (plan: FloorPlan | null, flat: boolean, upper?: UpperFloor[]) => void;
  /** Lay the plans of all these floors out side by side round the one of `set`, which has this number; null for that one alone. */
  spread: (floors: UpperFloor[] | null, at: number) => void;
  /** Place the plans for a view of this shape: the middle of it all in blocks, and its size as seen. */
  layOut: (loaded: LoadedSchematic, aspect: number) => { x: number; z: number; across: number; down: number; right: [number, number] };
  /** The way from one plan to another, in blocks. */
  between: (from: number, to: number) => { x: number; z: number };
  /** The floor on show with other furniture: `keep` are blocks to show on a plan whatever they are. */
  refit: (plan: FloorPlan, keep: Set<number>) => void;
  /** Draw the build with the floor set; `hidden` are blocks out of sight for other reasons. `landed` is called once all is in place, if that takes time. */
  draw: (loaded: LoadedSchematic, assets: McAssets, hidden: VoxelHidden, landed: () => void) => void;
  /** Show the outline of an upper floor, or with null of none. */
  point: (floor: number | null) => void;
  /** How far a plan goes on each side with its key there. */
  keyEnds: (loaded: LoadedSchematic) => { x0: number; x1: number; z0: number; z1: number };
  /** On a plan, show the roomiest clear space where the pointer is; null for none. */
  measure: (ray: THREE.Raycaster | null) => void;
  /** Mark these rooms on a plan, with the open floor of one, or with null all of the open floor. */
  showRooms: (rooms: RoomMark[] | null, selected: number) => void;
  /** Point out one of the rooms marked, or none. */
  pointRoom: (room: number | null) => void;
  /** Mark furniture on a plan, and show a piece before it is put down. */
  showPieces: (marks: PieceMark[], ghost: Ghost | null) => void;
  /** The place on a plan under the pointer, by z * width + x, or null. */
  placeAt: (ray: THREE.Raycaster) => number | null;
  /** The upper floor whose name is under the pointer, or null. */
  floorAt: (ray: THREE.Raycaster) => number | null;
  /** Whether a block is lifted off or in a wall that is down. */
  hidden: VoxelHidden;
  /** Change without motion the next time. */
  still: () => void;
  /** Forget the build: another one opens. */
  clear: () => void;
};

/** A room as marked on a plan: its places, by z * width + x. */
export type RoomMark = { cells: number[]; name: string };

/** How strongly a room is colored, and one pointed at. */
const ROOM_FILL = 0.28;
const ROOM_POINTED = 0.5;
/** From the edge of the chosen room to the middle of its name, in blocks. */
const NAME_AWAY = 1.7;
/** Of furniture on a plan, by how it is marked. */
const PIECE_COLORS: Record<PieceMark["kind"], number> = { fits: 0x6fe08a, careful: 0xffb84d, problem: 0xff5f57, chosen: 0xffffff, pointed: 0xf2d489 };

/** Line ends round the marked columns, at one height. */
function outlineOf(marks: Uint8Array, width: number, length: number, y: number): number[] {
  const at = (x: number, z: number) => x >= 0 && z >= 0 && x < width && z < length && marks[z * width + x] === 1;
  const edges: number[] = [];
  for (let z = 0; z <= length; z++) for (let x = 0; x <= width; x++) {
    if (at(x, z) !== at(x, z - 1)) edges.push(x, y, z, x + 1, y, z);
    if (at(x, z) !== at(x - 1, z)) edges.push(x, y, z, x, y, z + 1);
  }
  return edges;
}

/** The marked columns and all they enclose. */
function withoutHoles(marks: Uint8Array, width: number, length: number): Uint8Array {
  const out = new Uint8Array(marks.length).fill(1);
  const queue: number[] = [];
  const reach = (x: number, z: number) => {
    const cell = z * width + x;
    if (x < 0 || z < 0 || x >= width || z >= length || marks[cell] || !out[cell]) return;
    out[cell] = 0;
    queue.push(cell);
  };
  for (let x = 0; x < width; x++) [0, length - 1].forEach((z) => reach(x, z));
  for (let z = 0; z < length; z++) [0, width - 1].forEach((x) => reach(x, z));
  while (queue.length) {
    const cell = queue.pop()!;
    for (const [dx, dz] of SIDES) reach((cell % width) + dx, Math.floor(cell / width) + dz);
  }
  return out;
}

/** Something that comes and goes with the walls on some sides: blocks one by one, or a frame once they are there. */
type Wall = { bits: number; mesh: THREE.Object3D; materials: THREE.Material[] | null; up: number };

/** One block of a door or window: stripes across for a door, panes for a window, so they differ by more than color. */
function pattern(g: CanvasRenderingContext2D, kind: Opening["kind"], x: number, y: number, size: number, ink: string): void {
  g.save();
  g.beginPath();
  g.rect(x, y, size, size);
  g.clip();
  g.strokeStyle = ink;
  g.beginPath();
  if (kind === "door") {
    g.lineWidth = size * 0.17;
    for (let i = -2; i <= 2; i++) {
      g.moveTo(x + (i * size) / 2 - size * 0.25, y + size * 1.25);
      g.lineTo(x + (i * size) / 2 + size * 1.25, y - size * 0.25);
    }
  } else {
    g.lineWidth = size * 0.1;
    g.moveTo(x, y + size / 2);
    g.lineTo(x + size, y + size / 2);
    g.moveTo(x + size / 2, y);
    g.lineTo(x + size / 2, y + size);
  }
  g.stroke();
  g.restore();
}

/** That block over and over, one for each of the surface's own. */
function patternTexture(kind: Opening["kind"], ground: string, ink: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const g = canvas.getContext("2d")!;
  g.fillStyle = ground;
  g.fillRect(0, 0, 64, 64);
  pattern(g, kind, 0, 0, 64, ink);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const css = (color: number) => `#${color.toString(16).padStart(6, "0")}`;
const ON_PLAN: Record<Opening["kind"], string> = { window: "#ffffff", door: "#5a3c00" };
const KINDS = ["window", "door"] as const;

/** What the marks on a plan mean, drawn as they are on it. */
function keyTexture(): THREE.CanvasTexture {
  const px = 60;
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [KEY.width * px, KEY.length * px];
  const g = canvas.getContext("2d")!;
  g.fillStyle = css(CAP);
  g.strokeStyle = "#dfe7ff";
  g.lineWidth = 4;
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.strokeRect(5, 5, canvas.width - 10, canvas.height - 10);
  g.font = "600 42px system-ui, sans-serif";
  g.textBaseline = "middle";
  const swatch = (x: number, color: string, text: string, kind: Opening["kind"] | null) => {
    g.globalAlpha = kind ? 1 : 0.3;
    g.fillStyle = color;
    g.fillRect(x, 36, 96, 48);
    g.globalAlpha = 1;
    if (kind) for (const at of [0, 48]) pattern(g, kind, x + at, 36, 48, ON_PLAN[kind]);
    g.strokeStyle = color;
    g.strokeRect(x, 36, 96, 48);
    g.fillStyle = "#ffffff";
    g.fillText(text, x + 114, 63);
  };
  swatch(40, css(FRAME.window), "Window", "window");
  swatch(345, css(FRAME.door), "Door", "door");
  swatch(585, css(SPACE_COLORS[0]), "Open floor", null);
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 4;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const landingOf = (material: THREE.Material): THREE.Vector4 => (material.userData.landing as { value: THREE.Vector4 }).value;

export function createInsideView(scene: THREE.Scene, renderer: THREE.WebGLRenderer, camera: THREE.Camera, target: THREE.Vector3, redraw: () => void, onTurn: () => void): InsideView {
  const group = new THREE.Group();
  group.name = "inside";
  scene.add(group);
  let plan: FloorPlan | null = null;
  let flat = false;
  let upper: UpperFloor[] = [];
  /** What becomes of each block now, and before the last change. */
  let fate: Uint16Array | null = null;
  let size = { width: 0, length: 0 };
  let walls: Wall[] = [];
  /** How far up walls stood before they were drawn again for the same floor. */
  let stood = new Map<number, number>();
  let drawnBase = -1;
  /** Bits of the sides the viewer looks from. */
  let facing = 0;
  let moving: { mesh: THREE.Mesh; up: number; goes: boolean; done: () => void } | null = null;
  let names: THREE.Sprite[] = [];
  /** Sizes on a plan, and the stretch of floor each is of. */
  let sizes: { label: THREE.Sprite; space: Space }[] = [];
  /** The roomiest space where the pointer is on a plan. */
  let measured: { space: Space; group: THREE.Group } | null = null;
  /** The open floor or the rooms marked on a plan, and the plan they are of. */
  let marks: { group: THREE.Group; of: FloorPlan } | null = null;
  /** Blocks of furniture put in, which a plan always shows. */
  let keep = new Set<number>();
  /** Outlives a drawing, so a piece in hand does not blink. */
  const pieces = new THREE.Group();
  scene.add(pieces);
  let ghostMesh: { of: MeshArrays; mesh: THREE.Mesh } | null = null;
  let like: THREE.MeshBasicMaterial[] = [];
  let rooms: RoomMark[] | null = null;
  let chosen = 0;
  let owners: Int16Array = new Int16Array(0);
  let fillsOf: THREE.Mesh[] = [];
  /** The name of the chosen room, and half the size of the room. */
  let chosenName: { label: THREE.Sprite; middle: THREE.Vector3; half: [number, number] } | null = null;
  /** Outlines of the upper floors by their number. */
  const outlines = new Map<number, THREE.Object3D>();
  /** All floors, when they lie side by side, and the number of the one that can be worked on. */
  let paper: { floors: UpperFloor[]; at: number } | null = null;
  let laid: { on: SheetGrid; house: ReturnType<typeof endsOf>; right: [number, number] } | null = null;
  let sheets: { at: number; group: THREE.Group }[] = [];
  let last = 0;
  let quiet = false;
  let entering = false;
  let ticking = false;

  const frameLines = { window: line(FRAME.window, 3, 0.95), door: line(FRAME.door, 3, 0.95) };
  /** The same lying on a plan, where nothing hides them. */
  const planFrames = { window: line(FRAME.window, 2, 1), door: line(FRAME.door, 2, 1) };
  for (const each of Object.values(planFrames)) each.depthTest = false;
  const upperLines = line(0xf2d489, 3, 0.95);
  const planLines = line(0xdfe7ff, 2, 0.95);
  const glow = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const byKind = (make: (kind: Opening["kind"]) => THREE.MeshBasicMaterial) => Object.fromEntries(KINDS.map((kind) => [kind, make(kind)])) as Record<Opening["kind"], THREE.MeshBasicMaterial>;
  const glows = byKind((kind) => Object.assign(glow.clone(), { map: patternTexture(kind, "#707070", "#ffffff") }));
  const onPaper = (map: THREE.Texture) => new THREE.MeshBasicMaterial({ map, toneMapped: false, transparent: true, depthTest: false, depthWrite: false });
  const planFills = byKind((kind) => onPaper(patternTexture(kind, css(FRAME[kind]), ON_PLAN[kind])));
  let keyMaterial: THREE.MeshBasicMaterial | null = null;
  /** The key on the paper beside a plan, and the house it lies beyond. */
  let keyOn: { mesh: THREE.Mesh; house: ReturnType<typeof endsOf>; scale: number } | null = null;
  // From as far off as a plan is seen, depth is too coarse to lay this on the walls; nothing stands above it.
  const cap = new THREE.MeshBasicMaterial({ color: CAP, toneMapped: false, transparent: true, depthTest: false, depthWrite: false });
  planLines.depthTest = false;
  const spaceLines = SPACE_COLORS.map((color) => line(color, 2, 0.9));
  const sheetLines = line(0xf2d489, 3, 1);
  sheetLines.depthTest = false;
  const measureLines = line(0xffffff, 3, 1);
  const roomLines = line(0xf2d489, 4, 1);
  const pieceLines = Object.fromEntries(Object.entries(PIECE_COLORS).map(([kind, color]) => [kind, line(color, 4, 1)])) as Record<PieceMark["kind"], LineMaterial>;
  for (const each of [...spaceLines, measureLines, roomLines, ...Object.values(pieceLines)]) each.depthTest = false;

  function line(color: number, linewidth: number, opacity: number): LineMaterial {
    return new LineMaterial({ color, linewidth, transparent: true, opacity, depthWrite: false, toneMapped: false });
  }
  const syncResolution = () => {
    for (const each of [...Object.values(frameLines), ...Object.values(planFrames), upperLines, planLines, sheetLines, measureLines, roomLines, ...spaceLines, ...Object.values(pieceLines)]) each.resolution.set(renderer.domElement.clientWidth, renderer.domElement.clientHeight);
  };
  window.addEventListener("resize", syncResolution);

  function fates(loaded: LoadedSchematic, { base, top, room, ceiling, hides, level, stump, eaves }: FloorPlan): Uint16Array {
    const { width, height, length, blocks, palette } = loaded.volume;
    const clutter = palette.map((state) => flat && CLUTTER.test(state));
    const hung = palette.map((state) => HUNG.test(state));
    /** The sides a wall next to this place goes down for. */
    const wallBeside = (x: number, z: number, y: number) =>
      SIDES.reduce((bits, [dx, dz]) => {
        const [nx, nz] = [x + dx, z + dz];
        const next = nz * width + nx;
        return nx < 0 || nz < 0 || nx >= width || nz >= length || room[next] || y <= stump[next] ? bits : bits | hides[next];
      }, 0);
    const out = new Uint16Array(width * height * length);
    for (let y = 0; y < height; y++) for (let z = 0; z < length; z++) for (let x = 0; x < width; x++) {
      const column = z * width + x;
      const at = idxXyz(x, y, z, width, length);
      if (flat && keep.has(at) && y < top) continue;
      if (y >= top || (eaves[column] && y >= eaves[column]) || (room[column] && y >= ceiling[column])) out[at] = LIFTED;
      else if (!room[column] && y > stump[column]) out[at] = hides[column] | PLAN_ONLY;
      else if (room[column] && level[column] && y >= base && clutter[blocks[at]] && !palette[blocks[at - width * length]].endsWith("air")) out[at] = LIFTED;
      else if (room[column] && y > base && hung[blocks[at]]) {
        const bits = wallBeside(x, z, y);
        if (bits) out[at] = bits | PLAN_ONLY;
      }
    }
    return out;
  }

  /** The sides of all that is built, and how large the key is beside it. */
  function endsOf({ volume: { width, length, height, blocks, palette } }: LoadedSchematic): { x0: number; x1: number; z0: number; z1: number } {
    const air = palette.map((state) => state.endsWith("air"));
    const ends = { x0: width, x1: 0, z0: length, z1: 0 };
    for (let y = 0; y < height; y++) for (let z = 0; z < length; z++) for (let x = 0; x < width; x++) {
      if (air[blocks[idxXyz(x, y, z, width, length)]]) continue;
      if (x < ends.x0) ends.x0 = x;
      if (x >= ends.x1) ends.x1 = x + 1;
      if (z < ends.z0) ends.z0 = z;
      if (z >= ends.z1) ends.z1 = z + 1;
    }
    return ends;
  }
  const keyScale = ({ x0, x1, z0, z1 }: ReturnType<typeof endsOf>) => Math.max(0.6, Math.min(1.5, Math.max(x1 - x0, z1 - z0) / KEY.usual));

  function sunk(bits: number): boolean {
    return (bits & facing) !== 0;
  }

  /** The way to the right as seen, along one side of the house; null where that is too close to call. */
  function rightward(): [number, number] | null {
    const [x, , z] = camera.matrixWorld.elements;
    if (Math.abs(x) > Math.abs(z) * 1.1) return [Math.sign(x), 0];
    return Math.abs(z) > Math.abs(x) * 1.1 ? [0, Math.sign(z)] : null;
  }

  /** From the plan that can be worked on to another. */
  function toSheet(floor: number, from = paper?.at ?? 0): { x: number; z: number } {
    if (!laid) return { x: 0, z: 0 };
    const [[a, b], [c, d]] = [laid.on.place(from), laid.on.place(floor)];
    const [rx, rz] = laid.right;
    // Down on the screen is a quarter turn on from right.
    return { x: (c - a) * rx - (d - b) * rz, z: (c - a) * rz + (d - b) * rx };
  }

  function layOut(loaded: LoadedSchematic, aspect: number): { x: number; z: number; across: number; down: number; right: [number, number] } {
    const house = endsOf(loaded);
    const { x0, x1, z0, z1 } = house;
    const turn = camera.matrixWorld.elements;
    const right = rightward() ?? [Math.sign(turn[0]), 0];
    const [across, down] = right[0] ? [x1 - x0, z1 - z0] : [z1 - z0, x1 - x0];
    const key = KEY.away * 2 + KEY.length * 1.5;
    const on = sheetGrid(paper!.floors.length, { across, down }, key, aspect);
    laid = { on, house, right };
    placeSheets();
    nameSizes();
    // From the middle of the first plan to that of the paper with its names and key.
    const first = toSheet(0);
    const [toRight, toDown] = [(on.across - across) / 2, (on.down + key) / 2 - TITLE - down / 2];
    return { x: (x0 + x1) / 2 + first.x + toRight * right[0] - toDown * right[1], z: (z0 + z1) / 2 + first.z + toRight * right[1] + toDown * right[0], across: on.across + 2, down: on.down + key, right };
  }

  function placeSheets(): void {
    for (const { at, group: sheet } of sheets) {
      const { x, z } = toSheet(at);
      sheet.position.x = x;
      sheet.position.z = z;
      const title = sheet.userData.title as THREE.Sprite;
      const { house, right: [rx, rz] } = laid!;
      const up = (rx ? house.z1 - house.z0 : house.x1 - house.x0) / 2 + 2.4;
      title.position.x = (house.x0 + house.x1) / 2 - origin.x + up * rz;
      title.position.z = (house.z0 + house.z1) / 2 - origin.z - up * rx;
    }
  }

  /** All the plans together, as if they were one house. */
  function paperEnds(): ReturnType<typeof endsOf> {
    const { x0, x1, z0, z1 } = laid!.house;
    const ways = paper!.floors.map((_, i) => toSheet(i));
    const [xs, zs] = [ways.map(({ x }) => x), ways.map(({ z }) => z)];
    return { x0: x0 + Math.min(...xs), x1: x1 + Math.max(...xs), z0: z0 + Math.min(...zs), z1: z1 + Math.max(...zs) };
  }

  /** Write sizes as they are seen: across, then down. */
  function nameSizes(): void {
    const [right, , into, , upX, , upZ] = camera.matrixWorld.elements;
    if (chosenName) {
      // Beyond the wall at the top of the screen, so it hides no door and none of the sizes in the room.
      const { label, middle, half } = chosenName;
      const beyond = Math.abs(upX) > Math.abs(upZ) ? [Math.sign(upX) * (half[0] + NAME_AWAY), 0] : [0, Math.sign(upZ) * (half[1] + NAME_AWAY)];
      label.position.set(middle.x + beyond[0], middle.y, middle.z + beyond[1]);
    }
    const turned = Math.abs(into) > Math.abs(right);
    if (keyOn) {
      const { mesh, scale } = keyOn;
      const house = laid ? paperEnds() : keyOn.house;
      const [downX, downZ] = Math.abs(upX) > Math.abs(upZ) ? [-Math.sign(upX), 0] : [0, -Math.sign(upZ)];
      const off = KEY.away + (KEY.length * scale) / 2;
      mesh.rotation.y = Math.atan2(downX, downZ);
      mesh.position.x = (downX ? (downX > 0 ? house.x1 : house.x0) + downX * off : (house.x0 + house.x1) / 2) - origin.x;
      mesh.position.z = (downZ ? (downZ > 0 ? house.z1 : house.z0) + downZ * off : (house.z0 + house.z1) / 2) - origin.z;
    }
    for (const { label, space } of sizes) label.material = labelOf(turned ? `${space.length} × ${space.width}` : `${space.width} × ${space.length}`, "size");
  }

  function look(): void {
    if (flat) {
      facing = 0xfff;
      nameSizes();
      const right = laid && rightward();
      if (right && (right[0] !== laid!.right[0] || right[1] !== laid!.right[1])) onTurn();
      return;
    }
    const away = new THREE.Vector2(camera.position.x - target.x, camera.position.z - target.z);
    if (away.lengthSq() < 1e-6) return;
    away.normalize();
    let now = 0;
    SIDES.forEach(([dx, dz], side) => {
      const least = facing & (1 << side) && facing < PLAN_ONLY ? FACING.rises : FACING.sinks;
      if (away.x * dx + away.y * dz > least) now |= 1 << side;
    });
    CORNERS.forEach(([a, b], corner) => {
      if (now & (1 << a) && now & (1 << b)) now |= 16 << corner;
    });
    facing = now;
  }

  function stand({ mesh, materials, up }: Wall): void {
    mesh.visible = materials ? up > 0.001 : up > 0.9;
    materials?.forEach((each) => (landingOf(each).x = up));
  }

  function tick(): void {
    ticking = false;
    const now = performance.now();
    const passed = Math.min(LONGEST_STEP, now - last);
    last = now;
    look();
    let busy = false;
    for (const wall of walls) {
      // While upper floors land, the walls under them stand; when they go, the walls wait their turn.
      const goal = sunk(wall.bits) && !(moving && !(moving.goes && moving.up < ROOF_FIRST)) ? 0 : 1;
      if (wall.up === goal) continue;
      // One that turns back halfway goes the way it came.
      if (wall.up === 0 || wall.up === 1) wall.materials?.forEach((each) => (landingOf(each).z = goal ? LAND : POUR));
      wall.up = reducedMotion() ? goal : goal ? Math.min(1, wall.up + passed / WALL.drops) : Math.max(0, wall.up - passed / WALL.goes);
      stand(wall);
      busy = true;
    }
    if (moving) {
      moving.up = moving.goes ? Math.max(0, moving.up - passed / UPPER.goes) : Math.min(1, moving.up + passed / UPPER.drops);
      for (const each of moving.mesh.material as THREE.Material[]) landingOf(each).x = moving.up;
      if (moving.up === (moving.goes ? 0 : 1)) {
        const { done } = moving;
        dropMoving();
        done();
      }
      busy = true;
    }
    if (busy) redraw();
    if (plan || moving) run();
  }

  function run(): void {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(tick);
  }

  function dropMoving(): void {
    if (!moving) return;
    group.remove(moving.mesh);
    moving.mesh.geometry.dispose();
    for (const each of moving.mesh.material as THREE.Material[]) each.dispose();
    moving = null;
  }

  function dropParts(): void {
    stood = new Map(plan?.base === drawnBase ? walls.map(({ bits, up }) => [bits, up]) : []);
    drawnBase = plan?.base ?? -1;
    for (const child of [...group.children]) {
      if (child === moving?.mesh) continue;
      child.traverse((each) => (each as THREE.Sprite).isSprite || (each as THREE.Mesh).geometry?.dispose());
      group.remove(child);
    }
    for (const { materials } of walls) materials?.forEach((each) => each.dispose());
    walls = [];
    names = [];
    sizes = [];
    measured = null;
    marks = null;
    fillsOf = [];
    chosenName = null;
    keyOn = null;
    sheets = [];
    outlines.clear();
  }

  /**
   * Blocks that can come and go one by one, dropping from this high: layer by layer, each in a sweep across the house.
   * `sweep` is how much of the turn is the sweep's.
   */
  function piece(built: MeshArrays, origin: MeshArrays, like: THREE.MeshBasicMaterial[], from: number, sweep: number): THREE.Mesh {
    const geometry = geometryFromArrays(built, origin);
    const cells = built.cells!;
    let [low, high] = [Infinity, -Infinity];
    let [near, far] = [Infinity, -Infinity];
    for (let i = 0; i < cells.length; i += 3) {
      [low, high] = [Math.min(low, cells[i + 1]), Math.max(high, cells[i + 1])];
      [near, far] = [Math.min(near, cells[i] + cells[i + 2]), Math.max(far, cells[i] + cells[i + 2])];
    }
    const drop = new Float32Array((cells.length / 3) * 4);
    for (let i = 0, to = 0; i < cells.length; i += 3) {
      const [x, y, z] = [cells[i], cells[i + 1], cells[i + 2]];
      drop[to++] = x + 0.5 - origin.center[0];
      drop[to++] = y + 0.5 - origin.min[1];
      drop[to++] = z + 0.5 - origin.center[2];
      drop[to++] = (1 - sweep) * ((y - low) / Math.max(1, high - low)) + sweep * ((x + z - near) / Math.max(1, far - near));
    }
    geometry.setAttribute("drop", new THREE.BufferAttribute(drop, 4));
    const mesh = new THREE.Mesh(geometry, like.map((each) => gameLit(new THREE.MeshBasicMaterial({ map: each.map, vertexColors: true, transparent: each.transparent, depthWrite: each.depthWrite, alphaTest: each.alphaTest, side: each.side }))));
    mesh.material.forEach((each) => landingOf(each).set(1, from, LAND, low - 0.5 - origin.min[1]));
    // Blocks start above where they belong, which its bounds know nothing of.
    mesh.frustumCulled = false;
    return mesh;
  }

  function draw(loaded: LoadedSchematic, assets: McAssets, hidden: VoxelHidden, landed: () => void): void {
    const { volume, mesh: origin, display } = loaded;
    const { width, height, length, blocks, palette, stands } = volume;
    const at = (x: number, y: number, z: number) => idxXyz(x, y, z, width, length);
    const known = fate && size.width === width && fate.length === blocks.length ? fate : null;
    const before = known ?? new Uint16Array(blocks.length);
    const next = plan ? fates(loaded, plan) : new Uint16Array(blocks.length);
    const wasFacing = facing;
    size = { width, length };
    fate = next;
    // Walls that can sink let light through, or what is left of them would be as dark as the inside of a wall.
    const grid = spreadLight(width, height, length, blocks, palette, assets, (x, y, z) => next[at(x, y, z)] !== SHOWN || hidden(x, y, z));
    const build = (skip: VoxelHidden, light: LightGrid, apart = false) => buildSchematicMesh(width, height, length, blocks, palette, assets, skip, stands, light, apart);
    like = display.material as THREE.MeshBasicMaterial[];

    const wasMoving = moving !== null;
    dropMoving();
    const settle = () => {
      dropParts();
      display.geometry.dispose();
      display.geometry = geometryFromArrays(build((x, y, z) => next[at(x, y, z)] !== SHOWN || hidden(x, y, z), grid), origin);
      loaded.grid = grid;
      lightGround(loaded);
      addParts();
    };

    let [goes, comes] = [false, false];
    for (let cell = 0; cell < next.length && !(goes && comes); cell++) {
      if (next[cell] === LIFTED && before[cell] !== LIFTED) goes = true;
      if (next[cell] !== LIFTED && before[cell] === LIFTED) comes = true;
    }
    const still = wasMoving || quiet || reducedMotion() || (!goes && !comes);
    look();
    /** What can be seen of a floor once its walls have made way. */
    const seen = (of: Uint16Array, from: number, cell: number) => of[cell] !== LIFTED && (of[cell] & from) === 0;
    entering = !still && goes;
    if (still) settle();
    else if (goes) {
      const mesh = piece(build((x, y, z) => !(next[at(x, y, z)] === LIFTED && seen(before, wasFacing, at(x, y, z))) || hidden(x, y, z), loaded.grid, true), origin, like, UPPER.height, 0.25);
      for (const each of mesh.material as THREE.Material[]) landingOf(each).z = POP;
      settle();
      group.add(mesh);
      moving = { mesh, up: 1, goes, done: () => undefined };
    } else {
      // All that is there stays until the upper part has landed on it.
      const mesh = piece(build((x, y, z) => !(before[at(x, y, z)] === LIFTED && seen(next, plan ? facing : 0, at(x, y, z))) || hidden(x, y, z), grid, true), origin, like, UPPER.height, 0.25);
      for (const each of names) each.visible = false;
      // Walls that were down come back first, for the upper part to land on.
      moving = { mesh, up: walls.some(({ up }) => up < 1) ? -0.35 : 0, goes, done: () => (settle(), landed()) };
      for (const each of mesh.material as THREE.Material[]) landingOf(each).x = 0;
      group.add(mesh);
    }

    function addParts(): void {
      if (!plan) return;
      const { base } = plan;
      for (const bits of new Set(next)) {
        if (bits === SHOWN || bits === LIFTED) continue;
        const built = build((x, y, z) => next[at(x, y, z)] !== bits || hidden(x, y, z), grid, true);
        if (!built.positions.length) continue;
        const mesh = piece(built, origin, like, WALL.height, 0.6);
        mesh.castShadow = true;
        addWall(mesh, bits, mesh.material as THREE.Material[]);
      }
      addOpenings(plan.openings, base, origin);
      if (flat) addPlan(plan, loaded);
      if (flat && paper && laid) {
        for (const { plan: floor, name, at: number } of paper.floors) {
          const sheet = new THREE.Group();
          if (number !== paper.at) {
            const rest = fates(loaded, floor);
            const gone: VoxelHidden = (x, y, z) => rest[at(x, y, z)] !== SHOWN || hidden(x, y, z);
            const mesh = new THREE.Mesh(geometryFromArrays(build(gone, spreadLight(width, height, length, blocks, palette, assets, gone)), origin), like);
            mesh.frustumCulled = false;
            sheet.add(mesh);
            addWalls(floor, loaded, sheet);
            addSheetOutline(number, floor.base, sheet);
          }
          const title = textLabel(/^\d+$/.test(name) ? `Floor ${name}` : name, number === paper.at ? "floor" : "size");
          title.scale.set(6.4, 1.6, 1);
          title.position.y = floor.base + 2 - origin.min[1];
          sheet.userData.title = title;
          sheet.add(title);
          sheets.push({ at: number, group: sheet });
          group.add(sheet);
        }
        placeSheets();
        nameSizes();
      }
      if (!flat) addUpper(loaded);
      syncResolution();
    }
    quiet = false;
    last = performance.now();
    run();
  }

  /** Walls start as they should stand, except when the roof has just come off them: then they are up, and go. */
  function addWall(mesh: THREE.Object3D, bits: number, materials: THREE.Material[] | null = null): void {
    const wall = { bits, mesh, materials, up: stood.get(bits) ?? (entering || !sunk(bits) ? 1 : 0) };
    stand(wall);
    walls.push(wall);
    group.add(mesh);
  }

  function addOpenings(openings: Opening[], base: number, origin: LoadedSchematic["mesh"]): void {
    for (const opening of openings) {
      const { kind, along, across, out, from, to, low, high } = opening;
      // Just inside the wall, where it shows from the room.
      const place = (a: number, y: number, inward: number): [number, number, number] => {
        const c = across + 0.5 - out * inward;
        const [x, z] = along === "x" ? [a, c] : [c, a];
        return [x - origin.center[0], y - origin.min[1], z - origin.center[2]];
      };
      const [a0, a1, y0, y1] = [from + 0.06, to + 0.94, low + 0.05, high + 0.95];
      const each = new THREE.Group();
      const corners = [place(a0, y0, 0.53), place(a1, y0, 0.53), place(a1, y1, 0.53), place(a0, y1, 0.53)];
      const edges = corners.flatMap((corner, i) => [...corner, ...corners[(i + 1) % 4]]);
      const frame = new LineSegments2(new LineSegmentsGeometry().setPositions(edges), frameLines[kind]);
      frame.frustumCulled = false;
      frame.renderOrder = 8;
      each.add(frame, pane(corners, FRAME[kind], [0.34, 0.34, 0.34, 0.34], { material: glows[kind], wide: to - from + 1, high: high - low + 1 }));
      const side = SIDES.findIndex(([dx, dz]) => (along === "z" ? dx === out : dz === out));
      addWall(each, (1 << side) | PLAN_ONLY);
      // On a plan these lie in the walls.
      if (flat) continue;
      // Light on the floor, or for a door the way in: these stay when the wall is down.
      const reach = kind === "door" ? 1.6 : 2.6;
      const spill = kind === "door" ? 0 : 0.35;
      const y = base + 0.04;
      const pool = pane([place(a0, y, 0.5), place(a1, y, 0.5), place(a1 + spill, y, 0.5 + reach), place(a0 - spill, y, 0.5 + reach)], FRAME[kind], [0.2, 0.2, 0, 0]);
      pool.renderOrder = 6;
      group.add(pool);
      if (kind === "window" && low > base) {
        // On top of the low wall, where the window is once the wall is down.
        const sill = new LineSegments2(new LineSegmentsGeometry().setPositions([...place(a0, base + 1.06, 0), ...place(a1, base + 1.06, 0)]), frameLines.window);
        sill.frustumCulled = false;
        sill.renderOrder = 8;
        group.add(sill);
      }
    }
  }

  function pane(corners: [number, number, number][], color: number, strength: number[], patterned: { material: THREE.Material; wide: number; high: number } | null = null): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    const tint = new THREE.Color().setHex(color, THREE.LinearSRGBColorSpace);
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(corners.flat()), 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(strength.flatMap((each) => [tint.r * each, tint.g * each, tint.b * each])), 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    if (patterned) geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array([0, 0, patterned.wide, 0, patterned.wide, patterned.high, 0, patterned.high]), 2));
    const mesh = new THREE.Mesh(geometry, patterned?.material ?? glow);
    mesh.renderOrder = 7;
    return mesh;
  }

  /** The floors above, each by its name, with an outline for when it is pointed at. */
  function addUpper(loaded: LoadedSchematic): void {
    const { width, length } = loaded.volume;
    const { center, min } = loaded.mesh;
    for (const { plan: floor, name, at } of upper) {
      const marks = withoutHoles(floor.room.map((room, cell) => room | floor.wall[cell]), width, length);
      const edges = outlineOf(marks, width, length, floor.base);
      if (!edges.length) continue;
      const lines = new LineSegments2(new LineSegmentsGeometry().setPositions(edges.map((n, i) => n - [center[0], min[1], center[2]][i % 3])), upperLines);
      lines.frustumCulled = false;
      lines.renderOrder = 9;
      lines.visible = false;
      outlines.set(at, lines);
      group.add(lines);
      const label = textLabel(/^\d+$/.test(name) ? `Floor ${name}` : name, "floor");
      label.scale.set(3.6, 0.9, 1);
      const corner = marks.lastIndexOf(1);
      label.position.set((corner % width) + 1 - center[0], floor.base + 0.4 - min[1], Math.floor(corner / width) + 1 - center[2]);
      label.userData.floor = at;
      names.push(label);
      group.add(label);
    }
  }

  /** Round a plan that can be clicked, for while it is pointed at. */
  function addSheetOutline(at: number, base: number, into: THREE.Object3D): void {
    const { x0, x1, z0, z1 } = laid!.house;
    const y = base + 1.1 - origin.y;
    const [a, b, c, d] = [x0 - 1 - origin.x, z0 - 1 - origin.z, x1 + 1 - origin.x, z1 + 1 - origin.z];
    const lines = new LineSegments2(new LineSegmentsGeometry().setPositions([a, y, b, c, y, b, c, y, b, c, y, d, c, y, d, a, y, d, a, y, d, a, y, b]), sheetLines);
    lines.frustumCulled = false;
    lines.renderOrder = 10;
    lines.visible = false;
    outlines.set(at, lines);
    into.add(lines);
  }

  /** On a plan the walls are cut through and filled in, with windows and doors in them. */
  function addWalls({ base, wall, openings }: FloorPlan, loaded: LoadedSchematic, group: THREE.Object3D): void {
    const { width, length } = loaded.volume;
    const { center, min } = loaded.mesh;
    const points: number[] = [];
    for (let z = 0; z < length; z++) for (let x = 0; x < width; x++) {
      if (!wall[z * width + x]) continue;
      const [x0, z0, y] = [x - center[0], z - center[2], base + 1.02 - min[1]];
      points.push(x0, y, z0, x0, y, z0 + 1, x0 + 1, y, z0 + 1, x0, y, z0, x0 + 1, y, z0 + 1, x0 + 1, y, z0);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(points), 3));
    const filled = new THREE.Mesh(geometry, cap);
    filled.renderOrder = 4;
    group.add(filled);
    // The line stops at a door or window, which has its own.
    const walls = wall.slice();
    for (const { along, across, from, to } of openings) for (let i = from; i <= to; i++) walls[along === "x" ? across * width + i : i * width + across] = 0;
    const edges = outlineOf(walls, width, length, base + 1.04).map((n, i) => n - [center[0], min[1], center[2]][i % 3]);
    if (edges.length) {
      const lines = new LineSegments2(new LineSegmentsGeometry().setPositions(edges), planLines);
      lines.frustumCulled = false;
      lines.renderOrder = 8;
      group.add(lines);
    }
    for (const { kind, along, across, from, to } of openings) {
      const wide = to - from + 1;
      const geometry = new THREE.PlaneGeometry(wide, 1).rotateX(-Math.PI / 2);
      // One piece of the pattern for each block.
      const uv = geometry.getAttribute("uv");
      for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * wide);
      const mesh = new THREE.Mesh(geometry, planFills[kind]);
      const [x, z] = along === "x" ? [from + wide / 2, across + 0.5] : [across + 0.5, from + wide / 2];
      if (along === "z") mesh.rotation.y = Math.PI / 2;
      mesh.position.set(x - center[0], base + 1.05 - min[1], z - center[2]);
      mesh.renderOrder = 5;
      const [x0, x1, z0, z1] = along === "x" ? [from, to + 1, across, across + 1] : [across, across + 1, from, to + 1];
      const y = base + 1.06;
      const border = [[x0, z0, x1, z0], [x1, z0, x1, z1], [x1, z1, x0, z1], [x0, z1, x0, z0]].flatMap(([a, b, c, d]) => [a - center[0], y - min[1], b - center[2], c - center[0], y - min[1], d - center[2]]);
      const frame = new LineSegments2(new LineSegmentsGeometry().setPositions(border), planFrames[kind]);
      frame.frustumCulled = false;
      frame.renderOrder = 9;
      group.add(mesh, frame);
    }
  }

  /** A plan with its key, where each clear stretch of floor says its size. */
  function addPlan(plan: FloorPlan, loaded: LoadedSchematic): void {
    origin = { x: loaded.mesh.center[0], y: loaded.mesh.min[1], z: loaded.mesh.center[2] };
    addWalls(plan, loaded, group);
    const house = endsOf(loaded);
    const scale = paper ? 1.5 : keyScale(house);
    keyMaterial ??= onPaper(keyTexture());
    const key = new THREE.Mesh(new THREE.PlaneGeometry(KEY.width * scale, KEY.length * scale).rotateX(-Math.PI / 2), keyMaterial);
    key.position.y = plan.base + 1.05 - origin.y;
    key.renderOrder = 5;
    keyOn = { mesh: key, house, scale };
    group.add(key);
    nameSizes();
    addMarks();
  }

  /** The open floor cut into spaces, or the rooms with the spaces of the chosen one. */
  function addMarks(): void {
    if (!plan) return;
    const { base } = plan;
    marks = { group: new THREE.Group(), of: plan };
    group.add(marks.group);
    if (rooms) addRooms(rooms, base, marks.group);
    const spaces = rooms ? plan.spaces.filter(({ x, z }) => owners[z * size.width + x] === chosen) : plan.spaces;
    // Neighbors get different colors.
    const touch = (a: Space, b: Space) => a.x <= b.x + b.width && b.x <= a.x + a.width && a.z <= b.z + b.length && b.z <= a.z + a.length;
    const colors: number[] = [];
    spaces.forEach((space, i) => {
      const taken = new Set(colors.filter((_, other) => touch(space, spaces[other])));
      colors.push(Math.max(0, SPACE_COLORS.findIndex((_, color) => !taken.has(color))));
      const label = addSpace(marks!.group, space, base, SPACE_COLORS[colors[i]], spaceLines[colors[i]], 0);
      sizes.push({ label, space });
      // One block says so by itself.
      label.visible = space.width * space.length > 1;
    });
  }

  function addRooms(all: RoomMark[], base: number, into: THREE.Group): void {
    const { width, length } = size;
    const y = base + 1.03 - origin.y;
    all.forEach(({ cells, name }, i) => {
      const color = i % SPACE_COLORS.length;
      const own = new Uint8Array(width * length);
      const corners: number[] = [];
      for (const cell of cells) {
        own[cell] = 1;
        const [x, z] = [(cell % width) - origin.x, Math.floor(cell / width) - origin.z];
        corners.push(x, y, z, x, y, z + 1, x + 1, y, z + 1, x, y, z, x + 1, y, z + 1, x + 1, y, z);
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(corners), 3));
      const fill = new THREE.Mesh(geometry, flatFill(SPACE_COLORS[color], i === chosen ? 0 : ROOM_FILL));
      fill.renderOrder = 2;
      fillsOf.push(fill);
      const edges = outlineOf(own, width, length, base + 1.05).map((n, at) => n - [origin.x, origin.y, origin.z][at % 3]);
      const lines = new LineSegments2(new LineSegmentsGeometry().setPositions(edges), i === chosen ? roomLines : spaceLines[color]);
      lines.frustumCulled = false;
      lines.renderOrder = i === chosen ? 9 : 7;
      const label = textLabel(name, i === chosen ? "floor" : "size");
      const [xs, zs] = [cells.map((cell) => cell % width), cells.map((cell) => Math.floor(cell / width))];
      const mean = (of: number[]) => of.reduce((sum, n) => sum + n, 0) / of.length + 0.5;
      label.scale.set(4.4, 1.1, 1);
      label.position.set(mean(xs) - origin.x, y + 1, mean(zs) - origin.z);
      if (i === chosen) {
        const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs) + 1, Math.min(...zs), Math.max(...zs) + 1];
        chosenName = { label, middle: new THREE.Vector3((x0 + x1) / 2 - origin.x, y + 1, (z0 + z1) / 2 - origin.z), half: [(x1 - x0) / 2, (z1 - z0) / 2] };
      }
      into.add(fill, lines, label);
    });
  }

  function showRooms(next: RoomMark[] | null, selected: number): void {
    if (!next && !rooms) return;
    rooms = next;
    chosen = selected;
    owners = next ? roomOwners(next, plan?.room.length ?? 0) : new Int16Array(0);
    // Of another plan than the one drawn: they come with that.
    if (!marks || marks.of !== plan) return;
    measure(null);
    marks.group.traverse((each) => (each as THREE.Sprite).isSprite || (each as THREE.Mesh).geometry?.dispose());
    group.remove(marks.group);
    sizes = [];
    fillsOf = [];
    chosenName = null;
    addMarks();
    nameSizes();
    syncResolution();
    redraw();
  }

  function pointRoom(room: number | null): void {
    let changed = false;
    fillsOf.forEach((fill, i) => {
      const next = flatFill(SPACE_COLORS[i % SPACE_COLORS.length], i === chosen ? 0 : i === room ? ROOM_POINTED : ROOM_FILL);
      changed ||= fill.material !== next;
      fill.material = next;
    });
    if (changed) redraw();
  }

  function showPieces(all: PieceMark[], ghost: Ghost | null): void {
    if (!all.length && !ghost && !pieces.children.length) return;
    for (const child of [...pieces.children]) {
      pieces.remove(child);
      if (child !== ghostMesh?.mesh) (child as THREE.Mesh).geometry.dispose();
    }
    const { width, length } = size;
    if (plan && flat) for (const { columns, kind } of all) {
      const own = new Uint8Array(width * length);
      const y = plan.base + 1.07 - origin.y;
      const corners = columns.flatMap((cell) => {
        own[cell] = 1;
        const [x, z] = [(cell % width) - origin.x, Math.floor(cell / width) - origin.z];
        return [x, y, z, x, y, z + 1, x + 1, y, z + 1, x, y, z, x + 1, y, z + 1, x + 1, y, z];
      });
      if (!corners.length) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(corners), 3));
      const fill = new THREE.Mesh(geometry, flatFill(PIECE_COLORS[kind], ghost ? 0.35 : 0.18));
      fill.renderOrder = 13;
      const edges = outlineOf(own, width, length, plan.base + 1.07).map((n, at) => n - [origin.x, origin.y, origin.z][at % 3]);
      const lines = new LineSegments2(new LineSegmentsGeometry().setPositions(edges), pieceLines[kind]);
      lines.frustumCulled = false;
      lines.renderOrder = 15;
      pieces.add(fill, lines);
    }
    if (plan && flat && ghost && like.length) {
      if (ghostMesh?.of !== ghost.mesh) {
        dropGhost();
        const none = { ...ghost.mesh, center: [0, 0, 0], min: [0, 0, 0] } as MeshArrays;
        // Above all that is marked on the plan, which is drawn without depth.
        const materials = like.map((each) => gameLit(new THREE.MeshBasicMaterial({ map: each.map, vertexColors: true, transparent: true, opacity: 0.92, depthWrite: true, alphaTest: each.alphaTest, side: each.side })));
        ghostMesh = { of: ghost.mesh, mesh: new THREE.Mesh(geometryFromArrays(ghost.mesh, none), materials) };
        ghostMesh.mesh.frustumCulled = false;
        ghostMesh.mesh.renderOrder = 14;
      }
      ghostMesh!.mesh.position.set(ghost.x - origin.x, ghost.y - origin.y, ghost.z - origin.z);
      pieces.add(ghostMesh!.mesh);
    }
    syncResolution();
    redraw();
  }

  function dropGhost(): void {
    if (!ghostMesh) return;
    pieces.remove(ghostMesh.mesh);
    ghostMesh.mesh.geometry.dispose();
    for (const each of ghostMesh.mesh.material as THREE.Material[]) each.dispose();
    ghostMesh = null;
  }

  function placeAt(ray: THREE.Raycaster): number | null {
    const spot = plan && flat && !moving ? ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), origin.y - plan.base), new THREE.Vector3()) : null;
    if (!spot) return null;
    const [x, z] = [Math.floor(spot.x + origin.x), Math.floor(spot.z + origin.z)];
    return x < 0 || z < 0 || x >= size.width || z >= size.length ? null : z * size.width + x;
  }

  let origin = { x: 0, y: 0, z: 0 };
  /** A clear rectangle of floor, with its size on it; `over` raises it above others. */
  function addSpace(into: THREE.Object3D, { x, z, width: wide, length: long }: Space, base: number, color: number, line: LineMaterial, over: number): THREE.Sprite {
    const [x0, z0, x1, z1] = [x + 0.08 - origin.x, z + 0.08 - origin.z, x + wide - 0.08 - origin.x, z + long - 0.08 - origin.z];
    const y = base + 1.04 - origin.y;
    const fill = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2), flatFill(color, over ? 0.45 : 0.2));
    fill.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
    fill.renderOrder = over ? 8 : 3;
    const border = [[x0, z0, x1, z0], [x1, z0, x1, z1], [x1, z1, x0, z1], [x0, z1, x0, z0]].flatMap(([a, b, c, d]) => [a, y, b, c, y, d]);
    const lines = new LineSegments2(new LineSegmentsGeometry().setPositions(border), line);
    lines.frustumCulled = false;
    lines.renderOrder = over ? 9 : 7;
    const label = textLabel(`${wide} × ${long}`, "size");
    const scale = Math.min(3.4, Math.max(over ? 2.6 : 1.9, Math.min(wide * 0.9, long * 1.6)));
    label.scale.set(scale, scale / 4, 1);
    label.position.set((x0 + x1) / 2, y + 1, (z0 + z1) / 2);
    into.add(fill, lines, label);
    return label;
  }

  function measure(ray: THREE.Raycaster | null): void {
    const place = ray && placeAt(ray);
    const space = place === null || (rooms && owners[place] !== chosen) ? null : spaceAt(plan!.level, size.width, place % size.width, Math.floor(place / size.width));
    const was = measured?.space;
    if (!space && !was) return;
    if (space && was && (["x", "z", "width", "length"] as const).every((each) => space[each] === was[each])) return;
    if (measured) {
      measured.group.traverse((each) => (each as THREE.Sprite).isSprite || (each as THREE.Mesh).geometry?.dispose());
      group.remove(measured.group);
      sizes.pop();
      measured = null;
    }
    // Sizes under the space shown would run through its own.
    for (const { label, space: other } of sizes) {
      const covered = space && other.x < space.x + space.width && space.x < other.x + other.width && other.z < space.z + space.length && space.z < other.z + other.length;
      label.visible = !covered && other.width * other.length > 1;
    }
    if (space) {
      const shown = new THREE.Group();
      sizes.push({ label: addSpace(shown, space, plan!.base, 0xffffff, measureLines, 1), space });
      measured = { space, group: shown };
      group.add(shown);
      nameSizes();
      syncResolution();
    }
    redraw();
  }

  const fills = new Map<string, THREE.MeshBasicMaterial>();
  function flatFill(color: number, opacity: number): THREE.MeshBasicMaterial {
    const key = `${color} ${opacity}`;
    let fill = fills.get(key);
    if (!fill) fills.set(key, (fill = new THREE.MeshBasicMaterial({ color, opacity, transparent: true, toneMapped: false, depthTest: false, depthWrite: false })));
    return fill;
  }

  const labels = new Map<string, THREE.SpriteMaterial>();
  function labelOf(text: string, kind: "size" | "floor"): THREE.SpriteMaterial {
    const key = `${kind} ${text}`;
    let material = labels.get(key);
    if (!material) {
      const canvas = document.createElement("canvas");
      canvas.width = 512;
      canvas.height = 128;
      const g = canvas.getContext("2d")!;
      let px = 76;
      do g.font = `600 ${px}px system-ui, sans-serif`;
      while (g.measureText(text).width > 420 && (px -= 6) > 20);
      const wide = Math.min(500, g.measureText(text).width + 84);
      g.fillStyle = "rgba(20,26,48,0.88)";
      g.beginPath();
      g.roundRect(256 - wide / 2, 8, wide, 112, 56);
      g.fill();
      if (kind === "floor") {
        g.strokeStyle = "#f2d489";
        g.lineWidth = 5;
        g.stroke();
      }
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillStyle = kind === "floor" ? "#f2d489" : "#fff";
      g.fillText(text, 256, 68);
      material = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
      labels.set(key, material);
    }
    return material;
  }

  function textLabel(text: string, kind: "size" | "floor"): THREE.Sprite {
    const sprite = new THREE.Sprite(labelOf(text, kind));
    sprite.renderOrder = 12;
    return sprite;
  }

  return {
    active: () => plan !== null,
    keyEnds(loaded) {
      const ends = endsOf(loaded);
      const more = KEY.away * 2 + KEY.length * keyScale(ends);
      return { x0: ends.x0 - more, x1: ends.x1 + more, z0: ends.z0 - more, z1: ends.z1 + more };
    },
    point(floor) {
      let changed = false;
      outlines.forEach((lines, at) => {
        changed ||= lines.visible !== (at === floor);
        lines.visible = at === floor;
      });
      if (changed) redraw();
    },
    measure,
    showRooms,
    pointRoom,
    showPieces,
    placeAt,
    spread(floors, at) {
      paper = floors && { floors, at };
      if (!floors) laid = null;
    },
    layOut,
    between: (from, to) => toSheet(to, from),
    floorAt(ray) {
      if (plan && laid && paper) {
        if (moving) return null;
        const spot = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), origin.y - plan.base - 1), new THREE.Vector3());
        const { x0, x1, z0, z1 } = laid.house;
        return (spot && sheets.find(({ at, group: { position } }) => {
          const [x, z] = [spot.x - position.x + origin.x, spot.z - position.z + origin.z];
          return at !== paper!.at && x >= x0 - 1 && x <= x1 + 1 && z >= z0 - 1 && z <= z1 + 1;
        })?.at) ?? null;
      }
      const hit = moving ? undefined : ray.intersectObjects(names, false)[0];
      return hit ? (hit.object.userData.floor as number) : null;
    },
    set(next, onPlan, above = []) {
      upper = above;
      plan = next;
      flat = onPlan && next !== null;
    },
    refit(next, kept) {
      plan = next;
      keep = kept;
    },
    draw,
    still() {
      quiet = true;
    },
    hidden(x, y, z) {
      if (!plan || !fate) return false;
      const what = fate[idxXyz(x, y, z, size.width, size.length)];
      return what === LIFTED || (what !== SHOWN && sunk(what));
    },
    clear() {
      plan = null;
      paper = null;
      laid = null;
      flat = false;
      fate = null;
      quiet = false;
      keep = new Set();
      showPieces([], null);
      dropGhost();
      dropMoving();
      dropParts();
    },
  };
}
