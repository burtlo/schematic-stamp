/**
 * A flat map of a circuit: each layer seen from above (x across, z down, north at the top), drawn as redstone
 * symbols that light up with the run: dust glows with its power, torches and lamps light, repeaters and comparators
 * point the way the signal goes. Ports are marked with their letter.
 */
import type { Port } from "./benchDebug";

export type MapSize = { width: number; height: number; length: number };
export type StateAt = (x: number, y: number, z: number) => string | undefined;

const EMPTY = /^(air|cave_air|void_air|structure_void|light)$/;
const DIRS: Record<string, [number, number]> = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
const OPPOSITE: Record<string, string> = { north: "south", south: "north", east: "west", west: "east", up: "down", down: "up" };

const esc = (s: unknown) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function split(state: string): { block: string; props: Record<string, string> } {
  const s = state.replace(/^minecraft:/, "");
  const at = s.indexOf("[");
  const block = at < 0 ? s : s.slice(0, at);
  const props: Record<string, string> = {};
  if (at >= 0) {
    for (const part of s.slice(at + 1, -1).split(",")) {
      const [k, v] = part.split("=");
      if (k && v !== undefined) props[k] = v;
    }
  }
  return { block, props };
}

/** Dust colour for a power level: dark red when off, bright when full. */
export function dustColor(power: number): string {
  const t = Math.max(0, Math.min(15, power)) / 15;
  const r = Math.round(90 + 165 * t);
  const g = Math.round(10 + 40 * t);
  return `rgb(${r},${g},${Math.round(10 + 20 * t)})`;
}

/** An arrow (triangle) inside the cell pointing in a direction. */
function arrow(cx: number, cy: number, s: number, dir: string, fill: string): string {
  const [dx, dy] = DIRS[dir] ?? [0, -1];
  const px = -dy;
  const py = dx;
  const tip = [cx + dx * s * 0.34, cy + dy * s * 0.34];
  const a = [cx - dx * s * 0.22 + px * s * 0.26, cy - dy * s * 0.22 + py * s * 0.26];
  const b = [cx - dx * s * 0.22 - px * s * 0.26, cy - dy * s * 0.22 - py * s * 0.26];
  return `<polygon points="${tip.join(",")} ${a.join(",")} ${b.join(",")}" fill="${fill}"/>`;
}

/** The SVG body for one block at a cell. */
export function symbol(state: string, cx: number, cy: number, s: number): string {
  const { block, props } = split(state);
  const lit = props.lit === "true" || props.powered === "true";
  const glow = (on: boolean) => (on ? "#ff3b2f" : "#5a1a16");
  if (EMPTY.test(block)) return "";
  if (block === "redstone_wire") {
    const power = Number(props.power ?? 0);
    const color = dustColor(power);
    const sides = Object.keys(DIRS).filter((d) => props[d] && props[d] !== "none");
    const legs = (sides.length ? sides : Object.keys(DIRS))
      .map((d) => `<line x1="${cx}" y1="${cy}" x2="${cx + DIRS[d][0] * s / 2}" y2="${cy + DIRS[d][1] * s / 2}" stroke="${color}" stroke-width="${s * 0.16}" stroke-linecap="round"/>`)
      .join("");
    return `${legs}<circle cx="${cx}" cy="${cy}" r="${s * 0.16}" fill="${color}"/>` +
      (power ? `<text x="${cx + s * 0.3}" y="${cy - s * 0.22}" class="map-num">${power}</text>` : "");
  }
  if (block === "repeater" || block === "comparator") {
    const out = OPPOSITE[props.facing ?? "north"] ?? "south";
    const body = `<rect x="${cx - s * 0.42}" y="${cy - s * 0.42}" width="${s * 0.84}" height="${s * 0.84}" rx="${s * 0.1}" fill="#8b8b8b" stroke="#5f5f5f"/>`;
    const label = block === "repeater" ? props.delay ?? "1" : props.mode === "subtract" ? "−" : "C";
    const lock = props.locked === "true" ? `<line x1="${cx - s * 0.4}" y1="${cy}" x2="${cx + s * 0.4}" y2="${cy}" stroke="#222" stroke-width="${s * 0.08}"/>` : "";
    return body + arrow(cx, cy, s, out, glow(lit)) + lock + `<text x="${cx}" y="${cy + s * 0.12}" class="map-tag">${label}</text>`;
  }
  if (/redstone_(wall_)?torch/.test(block)) {
    const on = props.lit !== "false";
    return `<circle cx="${cx}" cy="${cy}" r="${s * 0.2}" fill="${glow(on)}" stroke="#2b1a10" stroke-width="${s * 0.06}"/>` +
      (on ? `<circle cx="${cx}" cy="${cy}" r="${s * 0.32}" fill="none" stroke="#ff3b2f" stroke-opacity="0.4" stroke-width="${s * 0.05}"/>` : "");
  }
  if (block === "redstone_lamp") {
    return `<rect x="${cx - s * 0.4}" y="${cy - s * 0.4}" width="${s * 0.8}" height="${s * 0.8}" rx="${s * 0.16}" fill="${props.lit === "true" ? "#ffd35a" : "#5b3d22"}" stroke="#3a2614"/>`;
  }
  if (block === "lever") {
    return `<rect x="${cx - s * 0.28}" y="${cy - s * 0.12}" width="${s * 0.56}" height="${s * 0.24}" rx="${s * 0.05}" fill="#777"/>` +
      `<line x1="${cx}" y1="${cy}" x2="${cx + (lit ? s * 0.3 : -s * 0.3)}" y2="${cy - s * 0.3}" stroke="${lit ? "#ff3b2f" : "#c9a36a"}" stroke-width="${s * 0.1}" stroke-linecap="round"/>`;
  }
  if (/_button$/.test(block)) {
    return `<rect x="${cx - s * 0.18}" y="${cy - s * 0.12}" width="${s * 0.36}" height="${s * 0.24}" rx="${s * 0.04}" fill="${lit ? "#ff3b2f" : "#a58a5c"}"/>`;
  }
  if (/_pressure_plate$/.test(block)) {
    const power = Number(props.power ?? 0);
    return (power ? `<text x="${cx}" y="${cy + s * 0.12}" class="map-num">${power}</text>` : "") + `<rect x="${cx - s * 0.36}" y="${cy - s * 0.36}" width="${s * 0.72}" height="${s * 0.72}" rx="${s * 0.08}" fill="none" stroke="${Number(props.power ?? 0) > 0 || lit ? "#ff3b2f" : "#a58a5c"}" stroke-width="${s * 0.08}"/>`;
  }
  if (/piston$/.test(block)) {
    const dir = props.facing ?? "north";
    const head = DIRS[dir];
    const extended = props.extended === "true";
    const body = `<rect x="${cx - s * 0.42}" y="${cy - s * 0.42}" width="${s * 0.84}" height="${s * 0.84}" rx="${s * 0.06}" fill="#6d6250" stroke="#3d362b"/>`;
    const face = head
      ? `<line x1="${cx + head[0] * s * (extended ? 0.62 : 0.38) - head[1] * s * 0.38}" y1="${cy + head[1] * s * (extended ? 0.62 : 0.38) - head[0] * s * 0.38}" x2="${cx + head[0] * s * (extended ? 0.62 : 0.38) + head[1] * s * 0.38}" y2="${cy + head[1] * s * (extended ? 0.62 : 0.38) + head[0] * s * 0.38}" stroke="${block.startsWith("sticky") ? "#7bc043" : "#c8b18a"}" stroke-width="${s * 0.12}"/>`
      : `<text x="${cx}" y="${cy + s * 0.12}" class="map-tag">${dir === "up" ? "↑" : "↓"}</text>`;
    return body + face;
  }
  if (block === "observer") {
    const dir = props.facing ?? "north";
    const body = `<rect x="${cx - s * 0.42}" y="${cy - s * 0.42}" width="${s * 0.84}" height="${s * 0.84}" rx="${s * 0.06}" fill="#5c5c5c" stroke="#333"/>`;
    const look = DIRS[dir] ? arrow(cx, cy, s, dir, "#bbb") : `<text x="${cx}" y="${cy + s * 0.12}" class="map-tag">${dir === "up" ? "↑" : "↓"}</text>`;
    return body + look + (lit ? `<circle cx="${cx}" cy="${cy}" r="${s * 0.09}" fill="#ff3b2f"/>` : "");
  }
  if (block === "daylight_detector") {
    const power = Number(props.power ?? 0);
    return `<path d="M ${cx - s * 0.36} ${cy + s * 0.14} A ${s * 0.36} ${s * 0.36} 0 0 1 ${cx + s * 0.36} ${cy + s * 0.14} Z" fill="${props.inverted === "true" ? "#5267a8" : "#e8c26a"}" stroke="#4a3b22"/>` +
      `<text x="${cx}" y="${cy + s * 0.38}" class="map-num">${power}</text>`;
  }
  if (block === "hopper") {
    const locked = props.enabled === "false";
    return `<polygon points="${cx - s * 0.38},${cy - s * 0.3} ${cx + s * 0.38},${cy - s * 0.3} ${cx},${cy + s * 0.34}" fill="#4d4d4d" stroke="${locked ? "#ff3b2f" : "#222"}" stroke-width="${s * 0.06}"/>`;
  }
  const solid = !/glass|slab|stairs|fence|wall|pane|bars|carpet|trapdoor|door|rail|sign|banner|torch|flower|grass|vine/.test(block);
  return `<rect x="${cx - s * 0.46}" y="${cy - s * 0.46}" width="${s * 0.92}" height="${s * 0.92}" rx="${s * 0.04}" fill="${solid ? "#4a4f5c" : "none"}" stroke="#6b7180" stroke-width="${solid ? 1 : 1.5}" ${solid ? "" : 'stroke-dasharray="3 2"'}/>`;
}

/** One SVG per layer, bottom first, with a cell per block; cells carry data-x/y/z for picking. */
export type MapOptions = {
  ids?: Map<string, { id: string; label: string }>;
  /** The selected cell, "x,y,z". */
  selected?: string;
  /** Watched cells and cells with a pause point, "x,y,z". */
  watched?: Set<string>;
  breaks?: Set<string>;
  /** Only these layers (all non-empty ones if not given). */
  only?: number[];
};

/** The short id shown in a cell: "#2" for lamp#2. */
const shortId = (id: string) => id.replace(/^.*#/, "#");

export function mapLayers(size: MapSize, stateAt: StateAt, ports: Port[], cell = 30, opts: MapOptions = {}): { y: number; svg: string }[] {
  const out: { y: number; svg: string }[] = [];
  const portAt = new Map(ports.map((p) => [`${p.x},${p.y},${p.z}`, p]));
  for (let y = 0; y < size.height; y++) {
    if (opts.only && !opts.only.includes(y)) continue;
    const body: string[] = [];
    let any = false;
    for (let z = 0; z < size.length; z++) {
      for (let x = 0; x < size.width; x++) {
        const state = stateAt(x, y, z) ?? "minecraft:air";
        const sym = symbol(state, x * cell + cell / 2, z * cell + cell / 2, cell);
        const port = portAt.get(`${x},${y},${z}`);
        if (sym || port) any = true;
        const badge = port
          ? `<rect x="${x * cell + 1}" y="${z * cell + 1}" width="${cell - 2}" height="${cell - 2}" fill="none" class="map-port ${port.kind}"/>` +
            `<text x="${x * cell + 3}" y="${z * cell + 10}" class="map-badge ${port.kind}">${esc(port.name)}</text>`
          : "";
        const key = `${x},${y},${z}`;
        const id = opts.ids?.get(key);
        const sel = opts.selected === key;
        const watched = opts.watched?.has(key);
        const paused = opts.breaks?.has(key);
        const marks =
          (id && !port && cell >= 22 ? `<text x="${x * cell + cell - 2}" y="${z * cell + cell - 2}" class="map-id">${esc(shortId(id.id))}</text>` : "") +
          (watched ? `<circle cx="${x * cell + cell - 5}" cy="${z * cell + 5}" r="3" class="map-watch"><title>watched</title></circle>` : "") +
          (paused ? `<rect x="${x * cell + 2}" y="${z * cell + cell - 8}" width="6" height="6" rx="1" class="map-break"/>` : "");
        body.push(`<g class="map-cell${sel ? " selected" : ""}" data-x="${x}" data-y="${y}" data-z="${z}"><title>${id ? `${esc(id.label)} · ` : ""}${esc(state.replace(/^minecraft:/, ""))} at ${key}${port ? ` · ${port.kind} ${esc(port.name)}` : ""}${watched ? " · watched" : ""}${paused ? " · has a pause point" : ""}</title>` +
          `<rect x="${x * cell}" y="${z * cell}" width="${cell}" height="${cell}" class="map-bg"/>${sym}${badge}${marks}` +
          (sel ? `<rect x="${x * cell + 1.5}" y="${z * cell + 1.5}" width="${cell - 3}" height="${cell - 3}" rx="3" class="map-selected"/>` : "") + `</g>`);
      }
    }
    if (!any) continue;
    const w = size.width * cell;
    const h = size.length * cell;
    out.push({ y, svg: `<svg class="bench-map-svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="Layer ${y}">${body.join("")}</svg>` });
  }
  return out;
}

/**
 * How big to draw the map's cells and how many layers to set side by side in a given width. One layer fills the
 * width (up to `max`); several are tiled in as many columns as keep each cell at least `min`, which takes the least
 * height. Cells never drop below `min`: past that the map scrolls sideways.
 */
export function mapGrid(
  layers: number,
  size: { width: number; length: number },
  avail: number,
  opts: { min?: number; max?: number; gap?: number } = {},
): { cols: number; cell: number } {
  const min = opts.min ?? 14;
  const max = opts.max ?? 48;
  const gap = opts.gap ?? 10;
  const fit = (cols: number) => Math.min(max, Math.floor((avail - gap * (cols - 1)) / (cols * size.width)));
  let cols = 1;
  for (let c = 2; c <= Math.max(1, layers); c++) {
    if (fit(c) < min) break;
    cols = c;
  }
  return { cols, cell: Math.max(min, fit(cols)) };
}
