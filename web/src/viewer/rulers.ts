/**
 * Rulers on the ground around the build, one block outside its size: a tick for every block edge, longer
 * ones every 5 and 10, and numbers that match the layer numbers and block positions. They run along all
 * four sides, so two are in view from any angle. A height ruler stands at whichever corner is at the
 * build's left edge as seen by the viewer, so it is never in front of the build.
 */
import * as THREE from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { LAYER_COLOR } from "./daylight";
import type { Layer } from "./layerOutline";
import type { Theme } from "./theme";

/** Blocks between the build and its rulers. */
export const RULER_GAP = 1;
/** Just off the ground, so the two never fight for the same pixels. */
const LIFT = 0.02;
const COLOR: Record<Theme, number> = { dark: 0xf0d78c, bright: 0x1f2747 };
const TICK = { minor: 0.3, five: 0.55, ten: 0.85 };

export type RulerMark = { at: number; tick: keyof typeof TICK; label: string };

/** Ticks along a side of `size` blocks: 0 to size, numbered as densely as stays readable at `scale`, the size always. */
export function rulerMarks(size: number, scale = 0.55): RulerMark[] {
  const room = scale * 1.2;
  const sparse = size <= 10 ? 1 : size <= 60 ? 5 : size <= 120 ? 10 : 25;
  const step = [1, 5, 10, 25].find((every) => every >= Math.max(sparse, room)) ?? 25;
  return Array.from({ length: size + 1 }, (_, at) => {
    const crowded = at !== size && size - at < Math.max(step / 2, room);
    return {
      at,
      tick: at === size || at % 10 === 0 ? "ten" : at % 5 === 0 ? "five" : "minor",
      label: at === size || (at % step === 0 && !crowded) ? String(at) : "",
    };
  });
}

/** How much larger ticks and numbers are drawn, so they stay readable when a big build is seen from afar. */
export function rulerScale(...sizes: number[]): number {
  return Math.min(3, Math.max(0.55, Math.max(...sizes) / 24));
}

export type RulerLayout = {
  /** Line segments as x0, z0, x1, z1 in schematic blocks. */
  thin: number[];
  thick: number[];
  labels: { text: string; x: number; z: number }[];
};

/** Everything drawn for a build of this size, in schematic blocks. */
export function rulerLayout(width: number, length: number): RulerLayout {
  const scale = rulerScale(width, length);
  const out: RulerLayout = { thin: [], thick: [], labels: [] };
  const side = (name: string, size: number, edge: number, outward: 1 | -1, place: (along: number, across: number) => [number, number]) => {
    const line = (list: number[], a: [number, number], b: [number, number]) => list.push(...a, ...b);
    const beyond = edge + outward * scale * (TICK.ten + 0.65);
    line(out.thick, place(0, edge), place(size, edge));
    for (const { at, tick, label } of rulerMarks(size, scale)) {
      line(tick === "minor" ? out.thin : out.thick, place(at, edge), place(at, edge + outward * scale * TICK[tick]));
      if (label) {
        const [x, z] = place(at, beyond);
        out.labels.push({ text: label, x, z });
      }
    }
    // The axis letter goes mid-side: at the ends, letters of two sides would meet in the corner.
    const [x, z] = place(size / 2, beyond + outward * scale * 1.15);
    out.labels.push({ text: name, x, z });
  };
  side("X", width, -RULER_GAP, -1, (along, across) => [along, across]);
  side("X", width, length + RULER_GAP, 1, (along, across) => [along, across]);
  side("Z", length, -RULER_GAP, -1, (along, across) => [across, along]);
  side("Z", length, width + RULER_GAP, 1, (along, across) => [across, along]);
  return out;
}

/** The height ruler, drawn upright: x runs to the side the ticks point to, y up from the build's floor. */
export function heightLayout(height: number, scale: number): { thin: number[]; thick: number[]; labels: { text: string; x: number; y: number }[] } {
  const thin: number[] = [];
  const thick = [0, 0, 0, height];
  const labels: { text: string; x: number; y: number }[] = [];
  for (const { at, tick, label } of rulerMarks(height, scale)) {
    (tick === "minor" ? thin : thick).push(0, at, -scale * TICK[tick], at);
    // The floor's 0 would run into the numbers on the ground.
    if (label && at) labels.push({ text: label, x: -scale * (TICK.ten + 0.75), y: at });
  }
  labels.push({ text: "Y", x: 0, y: height + scale * 0.9 });
  return { thin, thick, labels };
}

/** The corner furthest to the left in view: `across` and `ahead` say how far right and how far in front each is. */
export function leftmostCorner(corners: { across: number; ahead: number }[]): number {
  let best = -1;
  let least = Infinity;
  corners.forEach(({ across, ahead }, i) => {
    if (ahead <= 0 || across / ahead >= least) return;
    least = across / ahead;
    best = i;
  });
  return best;
}

export type RulerBuild = {
  width: number;
  height: number;
  length: number;
  /** Where the build is drawn: its middle, and its lowest point, in schematic blocks. */
  center: [number, number, number];
  min: [number, number, number];
  /** Lay them round this layer, not the ground: the floor of a house looked into. */
  floor?: number;
};

export type Rulers = {
  /** Lay rulers round a build; null takes them away. */
  set(build: RulerBuild | null): void;
  /** Mark a layer on the rulers, with its number; null for none. */
  point(layer: Layer | null): void;
  setEnabled(on: boolean): void;
  enabled(): boolean;
  setTheme(theme: Theme): void;
};

export function createRulers(scene: THREE.Scene, renderer: THREE.WebGLRenderer, initiallyOn: boolean, theme: Theme): Rulers {
  const group = new THREE.Group();
  group.name = "rulers";
  group.visible = initiallyOn;
  scene.add(group);
  const lineMaterial = (linewidth: number) => new LineMaterial({ color: COLOR[theme], linewidth, toneMapped: false });
  const thin = lineMaterial(1.4);
  const thick = lineMaterial(2.4);
  const texts = new Map<string, THREE.MeshBasicMaterial>();
  const plane = new THREE.PlaneGeometry(2, 1);
  let color = COLOR[theme];
  /** The height ruler, and the corners it can stand at. */
  const post = new THREE.Group();
  let corners: THREE.Vector3[] = [];
  let build: RulerBuild | null = null;
  let pointed: Layer | null = null;
  /** The marks of the layer pointed at: on the ground or round the build, and on the height ruler. */
  const marks = new THREE.Group();
  const postMarks = new THREE.Group();
  const markLine = new LineMaterial({ color: LAYER_COLOR, linewidth: 2.4, toneMapped: false });
  const markPost = new LineMaterial({ color: LAYER_COLOR, linewidth: 7, toneMapped: false });

  const syncResolution = () => {
    for (const material of [thin, thick, markLine, markPost]) material.resolution.set(renderer.domElement.clientWidth, renderer.domElement.clientHeight);
  };
  syncResolution();
  window.addEventListener("resize", syncResolution);

  function textMaterial(text: string): THREE.MeshBasicMaterial {
    const hit = texts.get(text);
    if (hit) return hit;
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 128;
    const g = canvas.getContext("2d")!;
    g.font = "bold 104px ui-monospace, Consolas, monospace";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = "#fff";
    g.fillText(text, 128, 70);
    const map = new THREE.CanvasTexture(canvas);
    map.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const material = new THREE.MeshBasicMaterial({ map, color, transparent: true, depthWrite: false, toneMapped: false });
    texts.set(text, material);
    return material;
  }

  const look = new THREE.Vector3();
  /** Lie flat with the top away from the viewer, in quarter turns, so numbers read upright from every side. */
  function faceViewer(this: THREE.Object3D, _renderer: unknown, _scene: unknown, camera: THREE.Camera): void {
    camera.getWorldDirection(look);
    const quarter = Math.PI / 2;
    const turn = Math.round(Math.atan2(-look.x, -look.z) / quarter) * quarter;
    if (this.rotation.z === turn) return;
    this.rotation.z = turn;
    this.updateMatrixWorld();
  }

  function addLines(to: THREE.Group, points: number[], material: LineMaterial): void {
    if (!points.length) return;
    const lines = new LineSegments2(new LineSegmentsGeometry().setPositions(points), material);
    lines.frustumCulled = false;
    to.add(lines);
  }

  function addNumber(to: THREE.Group, layer: Layer, x: number, y: number, z: number, size: number): THREE.Mesh {
    const material = textMaterial(String(layer.index)).clone();
    material.color.setHex(LAYER_COLOR);
    const label = new THREE.Mesh(plane, material);
    label.position.set(x, y, z);
    label.scale.setScalar(size * 1.3);
    to.add(label);
    return label;
  }

  function drawMarks(): void {
    for (const each of [marks, postMarks]) {
      for (const child of each.children) {
        if (child instanceof LineSegments2) child.geometry.dispose();
        else ((child as THREE.Mesh).material as THREE.Material).dispose();
      }
      each.clear();
    }
    if (!build || !pointed) return;
    const { width, height, length, center, min, floor } = build;
    const ends = [pointed.index, pointed.index + 1];
    if (pointed.axis === "y") {
      const [low, high] = ends.map((y) => y - (floor || 0));
      if (low < 0 || high > height) return;
      const scale = rulerScale(width, height, length);
      const [x0, x1, z0, z1] = [-RULER_GAP - center[0], width + RULER_GAP - center[0], -RULER_GAP - center[2], length + RULER_GAP - center[2]];
      const y = (low + high) / 2 - (floor ? 0 : min[1]);
      addLines(marks, [x0, y, z0, x1, y, z0, x1, y, z0, x1, y, z1, x1, y, z1, x0, y, z1, x0, y, z1, x0, y, z0], markLine);
      addLines(postMarks, [0, low, 0, 0, high, 0], markPost);
      addNumber(postMarks, pointed, scale * 1.1, (low + high) / 2 + scale * 0.7, 0, scale);
      return;
    }
    const scale = rulerScale(width, length);
    const reach = RULER_GAP + scale * TICK.ten;
    const alongX = pointed.axis === "x";
    const far = alongX ? length : width;
    const place = (along: number, across: number): [number, number, number] => (alongX ? [along - center[0], LIFT * 2, across - center[2]] : [across - center[0], LIFT * 2, along - center[2]]);
    addLines(marks, ends.flatMap((at) => [...place(at, -reach), ...place(at, far + reach)]), markLine);
    for (const across of [-reach - scale * 2.1, far + reach + scale * 2.1]) {
      const label = addNumber(marks, pointed, ...place(pointed.index + 0.5, across), scale);
      label.rotation.x = -Math.PI / 2;
      label.onBeforeRender = faceViewer;
    }
  }

  const seen = new THREE.Vector3();
  /** Before each frame: stand the height ruler at the build's left edge, turned to the viewer. */
  scene.onBeforeRender = (_renderer, _scene, camera) => {
    if (!group.visible || !corners.length) return;
    const at = leftmostCorner(
      corners.map((corner) => {
        seen.copy(corner).setY(corner.y + group.position.y).applyMatrix4(camera.matrixWorldInverse);
        return { across: seen.x, ahead: -seen.z };
      }),
    );
    post.visible = at >= 0;
    if (at < 0) return;
    camera.getWorldDirection(look);
    post.position.copy(corners[at]);
    post.rotation.y = Math.atan2(-look.x, -look.z);
    post.updateMatrixWorld();
  };

  return {
    set(next) {
      build = next;
      group.traverse((child) => {
        if (child instanceof LineSegments2) child.geometry.dispose();
      });
      group.clear();
      post.clear();
      group.position.y = build?.floor ? build.floor - build.min[1] : 0;
      corners = [];
      if (!next) return;
      const { width, height, length, center, min } = next;
      const layout = rulerLayout(width, length);
      for (const [flat, material] of [[layout.thin, thin], [layout.thick, thick]] as const) {
        const points: number[] = [];
        for (let i = 0; i < flat.length; i += 2) points.push(flat[i] - center[0], LIFT, flat[i + 1] - center[2]);
        addLines(group, points, material);
      }
      const scale = rulerScale(width, length);
      for (const { text, x, z } of layout.labels) {
        const label = new THREE.Mesh(plane, textMaterial(text));
        label.position.set(x - center[0], LIFT, z - center[2]);
        label.rotation.x = -Math.PI / 2;
        label.scale.setScalar(scale);
        label.onBeforeRender = faceViewer;
        group.add(label);
      }
      const tall = rulerScale(width, height, length);
      const upright = heightLayout(height, tall);
      for (const [flat, material] of [[upright.thin, thin], [upright.thick, thick]] as const) {
        const points: number[] = [];
        for (let i = 0; i < flat.length; i += 2) points.push(flat[i], flat[i + 1], 0);
        addLines(post, points, material);
      }
      for (const { text, x, y } of upright.labels) {
        const label = new THREE.Mesh(plane, textMaterial(text));
        label.position.set(x, y, 0);
        label.scale.setScalar(tall);
        post.add(label);
      }
      corners = [-RULER_GAP, width + RULER_GAP].flatMap((x) =>
        [-RULER_GAP, length + RULER_GAP].map((z) => new THREE.Vector3(x - center[0], next.floor ? 0 : -min[1], z - center[2])),
      );
      group.add(post, marks);
      post.add(postMarks);
      drawMarks();
    },
    point(layer) {
      pointed = layer;
      drawMarks();
    },
    setEnabled(on) {
      group.visible = on;
    },
    enabled: () => group.visible,
    setTheme(next) {
      color = COLOR[next];
      for (const material of [thin, thick, ...texts.values()]) material.color.setHex(color);
    },
  };
}
