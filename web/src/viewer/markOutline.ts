/**
 * Outlines many blocks at once, seen through other blocks: every block of a hovered list or settings row.
 * Touching blocks of a kind share one outline, around the shape they make.
 */
import * as THREE from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { baseName, type McAssets, type MeshArrays } from "../schem/meshBuild";
import { standBox, type Stand } from "../schem/armorStand";
import type { SchematicVolume } from "../schem/parseSchem";
import { blockAabb, voxelWorldOrigin, type Aabb } from "./blockBounds";
import { shapeEdges, type OutlineBox } from "./shapeOutline";

const PAD = 0.06;
/** How strongly lines show through the blocks in front of them; past this many lines they fade, or they would pile up into a haze. */
const BEHIND = 0.4;
const BEHIND_LINES = 500;

export type MarkOutline = {
  /** Outline these block indices and armour stands; none of either clears the marks. */
  set(cells: number[], volume: SchematicVolume | null, assets: McAssets | null, mesh: MeshArrays | null, stands?: Stand[]): void;
};

/** x, y, z of a block index in a volume. */
export function cellXyz(cell: number, width: number, length: number): [number, number, number] {
  const layer = width * length;
  const y = Math.floor(cell / layer);
  const rest = cell - y * layer;
  const z = Math.floor(rest / width);
  return [rest - z * width, y, z];
}

/** The twelve edges of the space a stand takes up, as line ends. */
function standEdges(stand: Stand): number[] {
  const { min, max } = standBox(stand);
  const corner = (bits: number) => [0, 1, 2].map((i) => (bits & (1 << i) ? max[i] + PAD : min[i] - PAD));
  const out: number[] = [];
  for (let from = 0; from < 8; from++) for (const bit of [1, 2, 4]) if (!(from & bit)) out.push(...corner(from), ...corner(from | bit));
  return out;
}

/** The block indices among these that are not hidden. */
export function shownCells(cells: number[], { width, length }: Pick<SchematicVolume, "width" | "length">, hidden: (x: number, y: number, z: number) => boolean): number[] {
  return cells.filter((cell) => !hidden(...cellXyz(cell, width, length)));
}

export function createMarkOutline(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  color = 0x5fd4ff,
  opacity = 0.9,
  renderOrder = 10,
): MarkOutline {
  const material = new LineMaterial({
    color,
    linewidth: 2,
    transparent: true,
    opacity: opacity * BEHIND,
    depthTest: false,
    depthWrite: false,
    worldUnits: false,
  });
  const lines = new LineSegments2(new LineSegmentsGeometry(), material);
  // The same lines again where nothing is in front of them: those stand out, the ones behind blocks stay faint.
  const frontMaterial = material.clone();
  frontMaterial.depthTest = true;
  frontMaterial.opacity = opacity;
  const front = new LineSegments2(lines.geometry, frontMaterial);
  for (const each of [lines, front]) {
    each.frustumCulled = false;
    each.renderOrder = renderOrder;
    each.visible = false;
    scene.add(each);
  }
  let lastKey = "";

  const syncResolution = () => {
    for (const each of [material, frontMaterial]) each.resolution.set(renderer.domElement.clientWidth, renderer.domElement.clientHeight);
  };
  window.addEventListener("resize", syncResolution);

  return {
    set(cells, volume, assets, mesh, stands = []) {
      const key = (cells.length || stands.length) && volume ? `${volume.blocks.length}|${cells.join(",")}|${stands.map(({ x, y, z }) => `${x} ${y} ${z}`).join()}` : "";
      if (key === lastKey) return;
      lastKey = key;
      if (!key || !volume || !mesh) {
        lines.visible = front.visible = false;
        return;
      }
      const boxOf = new Map<string, Aabb>();
      const boxes = cells.map((cell): OutlineBox => {
        const [x, y, z] = cellXyz(cell, volume.width, volume.length);
        const state = volume.palette[volume.blocks[cell]];
        const box = boxOf.get(state) ?? blockAabb(assets?.states[state]?.quads ?? []);
        boxOf.set(state, box);
        return { x, y, z, box, kind: baseName(state) };
      });
      const positions = [...shapeEdges(boxes, PAD), ...stands.flatMap(standEdges)];
      const origin = voxelWorldOrigin(0, 0, 0, mesh);
      for (let i = 0; i < positions.length; i++) positions[i] += origin[i % 3];
      material.opacity = opacity * BEHIND * Math.min(1, BEHIND_LINES / (positions.length / 6));
      const geometry = new LineSegmentsGeometry();
      geometry.setPositions(positions);
      lines.geometry.dispose();
      lines.geometry = front.geometry = geometry;
      lines.visible = front.visible = true;
      syncResolution();
    },
  };
}
