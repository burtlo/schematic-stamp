/**
 * Rulers on the ground around the build, one block outside its size: a tick for every block edge, longer
 * ones every 5 and 10, and numbers that match the layer numbers and block positions. They run along all
 * four sides, so two are in view from any angle.
 */
import * as THREE from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import type { Theme } from "./theme";

/** Blocks between the build and its rulers. */
export const RULER_GAP = 1;
/** Just off the ground, so the two never fight for the same pixels. */
const LIFT = 0.02;
const COLOR: Record<Theme, number> = { dark: 0xf0d78c, bright: 0x1f2747 };
const TICK = { minor: 0.3, five: 0.55, ten: 0.85 };

export type RulerMark = { at: number; tick: keyof typeof TICK; label: string };

/** Ticks along a side of `size` blocks: 0 to size, numbered as densely as stays readable, the size always. */
export function rulerMarks(size: number): RulerMark[] {
  const step = size <= 10 ? 1 : size <= 60 ? 5 : size <= 120 ? 10 : 25;
  return Array.from({ length: size + 1 }, (_, at) => {
    const crowded = at !== size && size - at < step / 2;
    return {
      at,
      tick: at === size || at % 10 === 0 ? "ten" : at % 5 === 0 ? "five" : "minor",
      label: at === size || (at % step === 0 && !crowded) ? String(at) : "",
    };
  });
}

/** How much larger ticks and numbers are drawn, so they stay readable when a big build is seen from afar. */
export function rulerScale(width: number, length: number): number {
  return Math.min(3, Math.max(0.55, Math.max(width, length) / 24));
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
    for (const { at, tick, label } of rulerMarks(size)) {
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

export type Rulers = {
  /** Lay rulers round a build; `center` is where its middle is, in schematic blocks. Null takes them away. */
  set(build: { width: number; length: number; center: [number, number, number] } | null): void;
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

  const syncResolution = () => {
    for (const material of [thin, thick]) material.resolution.set(renderer.domElement.clientWidth, renderer.domElement.clientHeight);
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

  return {
    set(build) {
      for (const child of group.children) if (child instanceof LineSegments2) child.geometry.dispose();
      group.clear();
      if (!build) return;
      const { width, length, center } = build;
      const layout = rulerLayout(width, length);
      for (const [flat, material] of [[layout.thin, thin], [layout.thick, thick]] as const) {
        if (!flat.length) continue;
        const points: number[] = [];
        for (let i = 0; i < flat.length; i += 2) points.push(flat[i] - center[0], LIFT, flat[i + 1] - center[2]);
        const lines = new LineSegments2(new LineSegmentsGeometry().setPositions(points), material);
        lines.frustumCulled = false;
        group.add(lines);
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
