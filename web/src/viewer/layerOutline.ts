/** Points out one layer of the build: its blocks are tinted, and a line runs round them that shows through what is in front. */
import * as THREE from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { idxXyz, type MeshArrays } from "../schem/meshBuild";
import type { SchematicVolume } from "../schem/parseSchem";
import { voxelWorldOrigin } from "./blockBounds";
import { LAYER_COLOR } from "./daylight";
import type { SliceAxis } from "./slices";

export type Layer = { axis: SliceAxis; index: number };

/** How far the line stays clear of the blocks. */
const PAD = 0.04;
const BEHIND = 0.35;
const AXES: Record<SliceAxis, 0 | 1 | 2> = { x: 0, y: 1, z: 2 };

/** The lines round the filled squares of a grid, as u0, v0, u1, v1, just outside them; neighbours share none, and straight runs are one line. */
export function gridEdges(filled: (u: number, v: number) => boolean, across: number, along: number, pad = 0): number[] {
  const at = (u: number, v: number) => u >= 0 && v >= 0 && u < across && v < along && filled(u, v);
  const out: number[] = [];
  const walk = (lines: number, steps: number, side: (line: number, step: number) => number, add: (line: number, from: number, to: number) => void) => {
    for (let line = 0; line <= lines; line++) {
      let from = 0;
      let way = 0;
      for (let step = 0; step <= steps; step++) {
        const next = step < steps ? side(line, step) : 0;
        if (next === way) continue;
        if (way) add(line + way * pad, from - pad, step + pad);
        [from, way] = [step, next];
      }
    }
  };
  walk(across, along, (u, v) => Number(at(u - 1, v)) - Number(at(u, v)), (u, from, to) => out.push(u, from, u, to));
  walk(along, across, (v, u) => Number(at(u, v - 1)) - Number(at(u, v)), (v, from, to) => out.push(from, v, to, v));
  return out;
}

/** The lines round a layer's blocks on both its faces, as x, y, z in schematic blocks. */
export function layerEdges({ width, height, length }: Pick<SchematicVolume, "width" | "height" | "length">, { axis, index }: Layer, filled: (x: number, y: number, z: number) => boolean): number[] {
  const size = [width, height, length];
  const a = AXES[axis];
  const [u, v] = [(a + 1) % 3, (a + 2) % 3];
  const point = (along: number, atU: number, atV: number) => {
    const p = [0, 0, 0];
    [p[a], p[u], p[v]] = [along, atU, atV];
    return p as [number, number, number];
  };
  const flat = gridEdges((atU, atV) => filled(...point(index, atU, atV)), size[u], size[v], PAD);
  const out: number[] = [];
  for (const face of [index, index + 1]) for (let i = 0; i < flat.length; i += 2) out.push(...point(face, flat[i], flat[i + 1]));
  return out;
}

export type LayerOutline = {
  /** Point out a layer, without the blocks that `hidden` leaves out; null for none. */
  set(layer: Layer | null, build: { volume: SchematicVolume; mesh: MeshArrays; display: THREE.Mesh } | null, hidden: (x: number, y: number, z: number) => boolean, isEmpty: (state: string) => boolean): void;
};

export function createLayerOutline(scene: THREE.Scene, renderer: THREE.WebGLRenderer): LayerOutline {
  const line = (opacity: number, depthTest: boolean) => {
    const material = new LineMaterial({ color: LAYER_COLOR, linewidth: 2, transparent: true, opacity, depthTest, depthWrite: false, toneMapped: false });
    const lines = new LineSegments2(new LineSegmentsGeometry(), material);
    lines.frustumCulled = false;
    lines.renderOrder = 9;
    lines.visible = false;
    scene.add(lines);
    return lines;
  };
  const both = [line(BEHIND, false), line(1, true)];

  return {
    set(layer, build, hidden, isEmpty) {
      for (const lines of both) lines.visible = false;
      if (!build) return;
      const { volume, mesh, display } = build;
      const origin = voxelWorldOrigin(0, 0, 0, mesh);
      for (const material of display.material as THREE.Material[]) {
        const tint = material.userData.layer.value as THREE.Vector4;
        if (layer) tint.set(AXES[layer.axis], layer.index + origin[AXES[layer.axis]], 1, 0);
        else tint.setX(-1);
      }
      if (!layer) return;
      const empty = volume.palette.map(isEmpty);
      const edges = layerEdges(volume, layer, (x, y, z) => !empty[volume.blocks[idxXyz(x, y, z, volume.width, volume.length)]] && !hidden(x, y, z));
      if (!edges.length) return;
      for (let i = 0; i < edges.length; i++) edges[i] += origin[i % 3];
      both[0].geometry.dispose();
      const geometry = new LineSegmentsGeometry().setPositions(edges);
      for (const lines of both) {
        lines.geometry = geometry;
        lines.visible = true;
        lines.material.resolution.set(renderer.domElement.clientWidth, renderer.domElement.clientHeight);
      }
    },
  };
}
