/**
 * Looking into a house: everything above one floor is lifted off, and the walls between the viewer and its rooms sink to
 * the height of a table, others rising again as the view turns. What was lifted off stays as a faint outline.
 * Windows and doors have a frame of light. floors.ts finds out what is where.
 */
import * as THREE from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { spreadLight, type LightGrid } from "../schem/light";
import { buildSchematicMesh, idxXyz, type McAssets, type VoxelHidden } from "../schem/meshBuild";
import { gameLit } from "./daylight";
import { CORNERS, SIDES, type FloorPlan, type Opening } from "./floors";
import { reducedMotion } from "./panelMotion";
import { geometryFromArrays, lightGround, type LoadedSchematic } from "./schematicMesh";

/** What becomes of a block: drawn as it is, lifted off, or part of a wall that sinks for some directions (the rest of the bits). */
const SHOWN = 0;
const LIFTED = 0xffff;
/** Sinks only on a plan. */
const PLAN_ONLY = 0x100;

const WALL_MS = 260;
const LIFT_MS = 520;
/** How high the lifted part rises before it is gone, in blocks. */
const LIFT = 5;
/** How squarely the viewer faces a side for its walls to sink; a little less to keep them down. */
const FACING = { sinks: 0.38, rises: 0.28 };
const FRAME: Record<Opening["kind"], number> = { window: 0x9fdcff, door: 0xffc861 };
const CAP = 0x20263f;

export type InsideView = {
  active: () => boolean;
  /** Look at a floor, or with null at the whole house again. Call `draw` after. */
  set: (plan: FloorPlan | null, flat: boolean) => void;
  /** Draw the build with the floor set; `hidden` are blocks out of sight for other reasons. */
  draw: (loaded: LoadedSchematic, assets: McAssets, hidden: VoxelHidden) => void;
  /** Whether a block is lifted off or in a wall that is down. */
  hidden: VoxelHidden;
  /** Change without motion the next time. */
  still: () => void;
  /** Forget the build: another one opens. */
  clear: () => void;
};

/** The most lines the outline of the lifted part is drawn with, one above the other. */
const GHOST_LINES = 4;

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

type Wall = { bits: number; mesh: THREE.Object3D; pivot: number; up: number };

export function createInsideView(scene: THREE.Scene, renderer: THREE.WebGLRenderer, camera: THREE.Camera, target: THREE.Vector3, redraw: () => void): InsideView {
  const group = new THREE.Group();
  group.name = "inside";
  scene.add(group);
  let plan: FloorPlan | null = null;
  let flat = false;
  /** What becomes of each block now, and before the last change. */
  let fate: Uint16Array | null = null;
  let size = { width: 0, length: 0 };
  let walls: Wall[] = [];
  /** How far up walls stood before they were drawn again for the same floor. */
  let stood = new Map<number, number>();
  let drawnBase = -1;
  /** Bits of the sides the viewer looks from. */
  let facing = 0;
  let moving: { mesh: THREE.Mesh; from: number; rise: boolean; done: () => void } | null = null;
  let last = 0;
  let quiet = false;
  let ticking = false;

  const frameLines = { window: line(FRAME.window, 3, 0.95), door: line(FRAME.door, 3, 0.95) };
  const ghostLines = line(0xbfd0ff, 1.5, 0.4);
  const planLines = line(0xdfe7ff, 2, 0.95);
  const glow = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  // From as far off as a plan is seen, depth is too coarse to lay this on the walls; nothing stands above it.
  const cap = new THREE.MeshBasicMaterial({ color: CAP, toneMapped: false, transparent: true, depthTest: false, depthWrite: false });
  planLines.depthTest = false;

  function line(color: number, linewidth: number, opacity: number): LineMaterial {
    return new LineMaterial({ color, linewidth, transparent: true, opacity, depthWrite: false, toneMapped: false });
  }
  const syncResolution = () => {
    for (const each of [frameLines.window, frameLines.door, ghostLines, planLines]) each.resolution.set(renderer.domElement.clientWidth, renderer.domElement.clientHeight);
  };
  window.addEventListener("resize", syncResolution);

  function fates(loaded: LoadedSchematic, { base, top, room, ceiling, hides }: FloorPlan): Uint16Array {
    const { width, height, length } = loaded.volume;
    const out = new Uint16Array(width * height * length);
    for (let y = 0; y < height; y++) for (let z = 0; z < length; z++) for (let x = 0; x < width; x++) {
      const column = z * width + x;
      const at = idxXyz(x, y, z, width, length);
      if (y >= top || (room[column] && y >= ceiling[column])) out[at] = LIFTED;
      else if (!room[column] && y > base) out[at] = hides[column] | PLAN_ONLY;
    }
    return out;
  }

  function sunk(bits: number): boolean {
    return (bits & facing) !== 0;
  }

  function look(): void {
    if (flat) {
      facing = 0xfff;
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

  function stand(wall: Wall): void {
    const { mesh, pivot, up } = wall;
    mesh.visible = up > 0.001;
    mesh.scale.y = Math.max(up, 0.001);
    mesh.position.y = pivot * (1 - mesh.scale.y);
  }

  function tick(): void {
    ticking = false;
    const now = performance.now();
    const passed = Math.min(64, now - last);
    last = now;
    look();
    let busy = false;
    for (const wall of walls) {
      const goal = sunk(wall.bits) ? 0 : 1;
      if (wall.up === goal) continue;
      wall.up = reducedMotion() ? goal : goal ? Math.min(1, wall.up + passed / WALL_MS) : Math.max(0, wall.up - passed / WALL_MS);
      stand(wall);
      busy = true;
    }
    if (moving) {
      const t = Math.min(1, (now - moving.from) / LIFT_MS);
      const gone = moving.rise ? t * t : (1 - t) * (1 - t);
      moving.mesh.position.y = gone * LIFT;
      for (const each of moving.mesh.material as THREE.Material[]) each.opacity = 1 - gone;
      if (t >= 1) {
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
      child.traverse((each) => (each as THREE.Mesh).geometry?.dispose());
      group.remove(child);
    }
    walls = [];
  }

  function draw(loaded: LoadedSchematic, assets: McAssets, hidden: VoxelHidden): void {
    const { volume, mesh: origin, display } = loaded;
    const { width, height, length, blocks, palette, stands } = volume;
    const before = fate && size.width === width && fate.length === blocks.length ? fate : new Uint16Array(blocks.length);
    const next = plan ? fates(loaded, plan) : new Uint16Array(blocks.length);
    size = { width, length };
    fate = next;
    // Walls that can sink let light through, or what is left of them would be as dark as the inside of a wall.
    const lightOf = (of: Uint16Array) => spreadLight(width, height, length, blocks, palette, assets, (x, y, z) => of[idxXyz(x, y, z, width, length)] !== SHOWN || hidden(x, y, z));
    const part = (skip: VoxelHidden, grid: LightGrid) => geometryFromArrays(buildSchematicMesh(width, height, length, blocks, palette, assets, skip, stands, grid), origin);
    const materials = display.material as THREE.MeshBasicMaterial[];

    const wasMoving = moving !== null;
    dropMoving();
    dropParts();
    const grid = lightOf(next);
    display.geometry.dispose();
    const settle = () => {
      display.geometry.dispose();
      display.geometry = part((x, y, z) => next[idxXyz(x, y, z, width, length)] !== SHOWN || hidden(x, y, z), grid);
      loaded.grid = grid;
      lightGround(loaded);
    };

    // What goes or comes back: it rises off the floor below, or settles on it.
    let [goes, comes] = [false, false];
    for (let cell = 0; cell < next.length && !(goes && comes); cell++) {
      if (next[cell] === LIFTED && before[cell] !== LIFTED) goes = true;
      if (next[cell] !== LIFTED && before[cell] === LIFTED) comes = true;
    }
    if ((goes || comes) && !wasMoving && !quiet && !reducedMotion()) {
      const [upper, lower] = goes ? [before, next] : [next, before];
      const at = (of: Uint16Array, x: number, y: number, z: number) => of[idxXyz(x, y, z, width, length)] === LIFTED;
      const mesh = new THREE.Mesh(
        part((x, y, z) => !(at(lower, x, y, z) && !at(upper, x, y, z)) || hidden(x, y, z), goes ? lightOf(before) : grid),
        materials.map((each) => gameLit(new THREE.MeshBasicMaterial({ map: each.map, vertexColors: true, transparent: true, alphaTest: 0.02, depthWrite: each.depthWrite }))),
      );
      mesh.renderOrder = 5;
      moving = { mesh, from: performance.now(), rise: goes, done: () => (goes ? undefined : (settle(), addParts())) };
      group.add(mesh);
      // Until the upper part has settled, the floor under it is all there is.
      display.geometry = part((x, y, z) => (goes ? next : before)[idxXyz(x, y, z, width, length)] === LIFTED || (goes && next[idxXyz(x, y, z, width, length)] !== SHOWN) || hidden(x, y, z), goes ? grid : lightOf(before));
      loaded.grid = grid;
      lightGround(loaded);
      if (goes) addParts();
    } else {
      settle();
      addParts();
    }

    function addParts(): void {
      if (!plan) return;
      const { base } = plan;
      const floorAt = base - origin.min[1];
      look();
      const kinds = new Set(next);
      for (const bits of kinds) {
        if (bits === SHOWN || bits === LIFTED) continue;
        const geometry = part((x, y, z) => next[idxXyz(x, y, z, width, length)] !== bits || hidden(x, y, z), grid);
        if (!geometry.getAttribute("position").count) continue;
        const mesh = new THREE.Mesh(geometry, display.material);
        mesh.castShadow = true;
        addWall(mesh, bits, floorAt + 1);
      }
      addOpenings(plan.openings, base, origin);
      addGhost(next, hidden, loaded, assets);
      if (flat) addPlan(plan, loaded);
      syncResolution();
    }
    quiet = false;
    last = performance.now();
    run();
  }

  /** Walls start as they should stand, except when they come into view with the whole house around them: those sink. */
  function addWall(mesh: THREE.Object3D, bits: number, pivot: number): void {
    const wall = { bits, mesh, pivot, up: stood.get(bits) ?? (moving?.rise || !sunk(bits) ? 1 : 0) };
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
      each.add(frame, pane(corners, FRAME[kind], [0.16, 0.16, 0.16, 0.16]));
      const side = SIDES.findIndex(([dx, dz]) => (along === "z" ? dx === out : dz === out));
      addWall(each, (1 << side) | PLAN_ONLY, (kind === "door" ? base + 0.05 : base + 1.03) - origin.min[1]);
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

  function pane(corners: [number, number, number][], color: number, strength: number[]): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    const tint = new THREE.Color().setHex(color, THREE.LinearSRGBColorSpace);
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(corners.flat()), 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(strength.flatMap((each) => [tint.r * each, tint.g * each, tint.b * each])), 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    const mesh = new THREE.Mesh(geometry, glow);
    mesh.renderOrder = 7;
    return mesh;
  }

  /** The outline of what was lifted off, at a few heights, like the lines of a map. */
  function addGhost(of: Uint16Array, hidden: VoxelHidden, loaded: LoadedSchematic, assets: McAssets): void {
    if (flat) return;
    const { width, height, length, blocks, palette } = loaded.volume;
    const empty = new Set(assets.empty);
    const drawn = palette.map((state) => !empty.has(state) && !empty.has(state.split("[", 1)[0]));
    const from = plan!.top;
    const edges: number[] = [];
    for (let y = from; y < height; y += Math.max(3, Math.ceil((height - from) / GHOST_LINES))) {
      const filled = new Uint8Array(width * length);
      for (let z = 0; z < length; z++) for (let x = 0; x < width; x++) {
        const at = idxXyz(x, y, z, width, length);
        if (of[at] === LIFTED && drawn[blocks[at]] && !hidden(x, y, z)) filled[z * width + x] = 1;
      }
      edges.push(...outlineOf(withoutHoles(filled, width, length), width, length, y));
    }
    if (!edges.length) return;
    const { center, min } = loaded.mesh;
    const shift = [center[0], min[1], center[2]];
    const lines = new LineSegments2(new LineSegmentsGeometry().setPositions(edges.map((n, i) => n - shift[i % 3])), ghostLines);
    lines.frustumCulled = false;
    lines.renderOrder = 9;
    group.add(lines);
  }

  /** On a plan the walls are cut through and filled in, and each room says its size. */
  function addPlan({ base, wall, rooms }: FloorPlan, loaded: LoadedSchematic): void {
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
    const edges = outlineOf(wall, width, length, base + 1.04).map((n, i) => n - [center[0], min[1], center[2]][i % 3]);
    if (edges.length) {
      const lines = new LineSegments2(new LineSegmentsGeometry().setPositions(edges), planLines);
      lines.frustumCulled = false;
      lines.renderOrder = 8;
      group.add(lines);
    }
    for (const room of rooms) {
      if (Math.min(room.width, room.length) < 3) continue;
      const label = sizeLabel(`${room.width} × ${room.length}`);
      const scale = Math.min(3.4, room.width * 0.85, room.length * 1.4);
      label.scale.set(scale, scale / 4, 1);
      label.position.set(room.x + room.width / 2 - center[0], base + 2 - min[1], room.z + room.length / 2 - center[2]);
      group.add(label);
    }
  }

  const labels = new Map<string, THREE.SpriteMaterial>();
  function sizeLabel(text: string): THREE.Sprite {
    let material = labels.get(text);
    if (!material) {
      const canvas = document.createElement("canvas");
      canvas.width = 512;
      canvas.height = 128;
      const g = canvas.getContext("2d")!;
      g.fillStyle = "rgba(20,26,48,0.82)";
      g.beginPath();
      g.roundRect(56, 8, 400, 112, 56);
      g.fill();
      g.font = "600 76px system-ui, sans-serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillStyle = "#fff";
      g.fillText(text, 256, 68);
      material = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
      labels.set(text, material);
    }
    const sprite = new THREE.Sprite(material);
    sprite.renderOrder = 12;
    return sprite;
  }

  return {
    active: () => plan !== null,
    set(next, onPlan) {
      plan = next;
      flat = onPlan && next !== null;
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
      flat = false;
      fate = null;
      quiet = false;
      dropMoving();
      dropParts();
    },
  };
}
