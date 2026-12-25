import * as THREE from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import type { McAssets, MeshArrays } from "../schem/meshBuild";
import type { VoxelHit } from "./blockPick";
import {
  aabbEdges,
  blockAabb,
  blockShapeEdges,
  expandAabb,
  scaleEdgesFromCenter,
  UNIT_CUBE,
  voxelWorldOrigin,
} from "./blockBounds";

const GOLD = 0xf0d78c;
const SHAPE_SCALE = 1.02;
const BOUNDS_PAD = 0.04;

export type HoverOutline = {
  /** `held` draws it bolder: a block selected with a click. */
  set(hit: VoxelHit | null, assets: McAssets | null, mesh: MeshArrays | null, held?: boolean): void;
  dispose(): void;
};

function makeLines(color: number, width: number, opacity: number, depthTest: boolean): LineSegments2 {
  const geometry = new LineSegmentsGeometry();
  geometry.setPositions([0, 0, 0, 0, 0, 0]);
  const material = new LineMaterial({
    color,
    linewidth: width,
    transparent: opacity < 1,
    opacity,
    depthTest,
    depthWrite: false,
    worldUnits: false,
  });
  const lines = new LineSegments2(geometry, material);
  lines.frustumCulled = false;
  lines.renderOrder = depthTest ? 8 : 9;
  return lines;
}

function setLinePositions(lines: LineSegments2, positions: number[]): void {
  if (positions.length < 6) {
    lines.visible = false;
    return;
  }
  const geometry = new LineSegmentsGeometry();
  geometry.setPositions(positions);
  lines.geometry.dispose();
  lines.geometry = geometry;
  lines.visible = true;
}

export function createHoverOutline(scene: THREE.Scene, renderer: THREE.WebGLRenderer): HoverOutline {
  const group = new THREE.Group();
  group.name = "hover-outline";
  group.visible = false;
  const shape = makeLines(GOLD, 2.25, 1, true);
  const bounds = makeLines(GOLD, 1.5, 0.45, false);
  group.add(shape, bounds);
  scene.add(group);

  let lastKey = "";
  let lastState = "";

  const syncResolution = (): void => {
    const width = renderer.domElement.clientWidth;
    const height = renderer.domElement.clientHeight;
    shape.material.resolution.set(width, height);
    bounds.material.resolution.set(width, height);
  };
  syncResolution();
  window.addEventListener("resize", syncResolution);

  return {
    set(hit, assets, mesh, held = false) {
      if (!hit || !mesh) {
        lastKey = "";
        lastState = "";
        group.visible = false;
        return;
      }
      shape.material.linewidth = held ? 4 : 2.25;
      bounds.material.linewidth = held ? 2.5 : 1.5;
      bounds.material.opacity = held ? 0.9 : 0.45;
      const key = `${hit.x},${hit.y},${hit.z}|${hit.state}`;
      if (key === lastKey) return;
      lastKey = key;
      if (hit.state !== lastState) {
        lastState = hit.state;
        const quads = assets?.states[hit.state]?.quads ?? [];
        const aabb = blockAabb(quads);
        const shapeEdges = quads.length ? blockShapeEdges(quads) : aabbEdges(UNIT_CUBE);
        setLinePositions(shape, scaleEdgesFromCenter(shapeEdges, aabb, SHAPE_SCALE));
        setLinePositions(bounds, aabbEdges(expandAabb(aabb, BOUNDS_PAD)));
      }
      const origin = voxelWorldOrigin(hit.x, hit.y, hit.z, mesh);
      group.position.set(origin[0], origin[1], origin[2]);
      group.visible = true;
      syncResolution();
    },
    dispose() {
      window.removeEventListener("resize", syncResolution);
      scene.remove(group);
      group.traverse((obj) => {
        const lines = obj as LineSegments2;
        if (!lines.isLineSegments2) return;
        lines.geometry.dispose();
        lines.material.dispose();
      });
    },
  };
}
