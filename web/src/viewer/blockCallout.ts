/**
 * A label hanging off the selected block in the 3D view: a leader line from the block's top screen corner out to a
 * tag naming it ("Lamp L1") with its state at the replay's tick. It follows the block as the camera moves.
 */
import * as THREE from "three";
import type { Aabb } from "./blockBounds";

export type CalloutInfo = {
  title: string;
  /** "input" or "output" for a port, which tints the tag's edge. */
  kind?: string;
  value: string;
  on: boolean;
};

export type BlockCallout = {
  /** Shows the tag on a world-space box, or hides it with null. */
  set(box: Aabb | null, info: CalloutInfo | null): void;
  /** Moves the tag to where the box is on screen now; call once a frame. */
  frame(): void;
};

/** How far the leader rises from the corner, and how long its shelf under the tag is, in pixels. */
const RISE = 34;
const SHELF = 14;
const MARGIN = 8;

/** The corner of a box that sits highest on screen (rightmost on ties), in pixels within the canvas. */
export function topCorner(points: Array<[number, number]>): [number, number] {
  return points.reduce((best, p) => (p[1] < best[1] - 0.5 || (Math.abs(p[1] - best[1]) <= 0.5 && p[0] > best[0]) ? p : best));
}

export function createBlockCallout(container: HTMLElement, camera: THREE.Camera): BlockCallout {
  const svgNs = "http://www.w3.org/2000/svg";
  const layer = document.createElement("div");
  layer.className = "block-callout";
  layer.hidden = true;
  const svg = document.createElementNS(svgNs, "svg");
  const line = document.createElementNS(svgNs, "polyline");
  const dot = document.createElementNS(svgNs, "circle");
  dot.setAttribute("r", "3");
  svg.append(line, dot);
  const tag = document.createElement("div");
  tag.className = "block-callout-tag";
  layer.append(svg, tag);
  container.append(layer);

  let box: Aabb | null = null;
  const v = new THREE.Vector3();

  return {
    set(next, info) {
      box = next && info ? next : null;
      layer.hidden = !box;
      if (!box || !info) return;
      tag.className = `block-callout-tag${info.kind ? ` ${info.kind}` : ""}`;
      tag.innerHTML = "";
      const title = document.createElement("b");
      title.textContent = info.title;
      const value = document.createElement("span");
      value.className = `block-callout-value${info.on ? " on" : ""}`;
      value.textContent = info.value;
      tag.append(title, value);
      this.frame();
    },
    frame() {
      if (!box) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      const points: Array<[number, number]> = [];
      for (const x of [box.min[0], box.max[0]])
        for (const y of [box.min[1], box.max[1]])
          for (const z of [box.min[2], box.max[2]]) {
            v.set(x, y, z).project(camera);
            if (v.z > 1) continue;
            points.push([(v.x + 1) * 0.5 * w, (1 - v.y) * 0.5 * h]);
          }
      if (!points.length) {
        layer.style.visibility = "hidden";
        return;
      }
      layer.style.visibility = "";
      const [cx, cy] = topCorner(points);
      const tw = tag.offsetWidth;
      const th = tag.offsetHeight;
      const right = cx + RISE + SHELF + tw + MARGIN <= w;
      const dir = right ? 1 : -1;
      const ex = cx + dir * RISE;
      const ey = Math.max(th + MARGIN, cy - RISE);
      const sx = ex + dir * SHELF;
      line.setAttribute("points", `${cx},${cy} ${ex},${ey} ${sx},${ey}`);
      dot.setAttribute("cx", String(cx));
      dot.setAttribute("cy", String(cy));
      tag.style.left = `${right ? sx : sx - tw}px`;
      tag.style.top = `${ey - th}px`;
      tag.classList.toggle("left", !right);
    },
  };
}
