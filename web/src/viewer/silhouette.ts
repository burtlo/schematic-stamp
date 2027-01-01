/** The build seen from the side it is looked at, as a small picture to pick layers on: Y up and down, X and Z across. */
import { idxXyz } from "../schem/meshBuild";
import type { SchematicVolume } from "../schem/parseSchem";
import { LAYER_COLOR } from "./daylight";
import { isSliceVisible, sliceCount, sliceLabel, type SliceAxis, type SliceState } from "./slices";

type Blocks = Pick<SchematicVolume, "width" | "height" | "length" | "blocks" | "palette">;
/** Which blocks run across the picture, and whether they count down from left to right. */
export type Side = { across: "x" | "z"; flipped: boolean };
/** Depth of the nearest block by (height - 1 - y) * wide + place from the left; -1 where there is none. */
export type Silhouette = { wide: number; high: number; deep: number; depth: Int32Array };

/** Tallest the build is drawn, and the largest a block of a small one. */
const MOST_HIGH = 150;
const MOST_CELL = 11;
/** A layer is at least this thick where there is room, even if a long or tall build is squeezed the other way for it. */
const LEAST_LAYER = 4;
/** How far beside the picture still counts as on it. */
const BESIDE = 12;
/** Room for the numbers, left of the picture and under it. */
const GUTTER = 30;
const FOOT = 17;
/** A pointer that moves less than this while pressed has clicked. */
const DRAG_PX = 4;
/** The view turns this far past a corner before the picture follows, so it never flickers there. */
const STICKY = 0.12;

/** The side to show for a view whose right is (x, z) on the ground. Left in the picture is left in the view. */
export function sideFor(axis: SliceAxis, right: { x: number; z: number }, before: Side | null = null): Side {
  const lean = Math.abs(right.x) - Math.abs(right.z);
  const across = axis !== "y" ? axis : before && Math.abs(lean) < STICKY ? before.across : lean >= 0 ? "x" : "z";
  const way = right[across];
  return { across, flipped: before?.across === across && Math.abs(way) < STICKY ? before.flipped : way < 0 };
}

export function silhouetteOf({ width, height, length, blocks, palette }: Blocks, isEmpty: (state: string) => boolean, { across, flipped }: Side): Silhouette {
  const empty = palette.map(isEmpty);
  const alongX = across === "x";
  const [wide, deep] = alongX ? [width, length] : [length, width];
  // Looking with X to the right is looking from high Z; with Z to the right, from low X.
  const fromHigh = alongX !== flipped;
  const depth = new Int32Array(wide * height).fill(-1);
  for (let y = 0; y < height; y++) {
    for (let left = 0; left < wide; left++) {
      const place = flipped ? wide - 1 - left : left;
      for (let d = 0; d < deep; d++) {
        const back = fromHigh ? deep - 1 - d : d;
        if (empty[blocks[alongX ? idxXyz(place, y, back, width, length) : idxXyz(back, y, place, width, length)]]) continue;
        depth[(height - 1 - y) * wide + left] = d;
        break;
      }
    }
  }
  return { wide, high: height, deep, depth };
}

/** Layers that get a number: every 1, 5, 10 or 25, whichever leaves `room` px between them, and the last one. */
export function numberedLayers(count: number, cell: number, room: number): number[] {
  const step = [1, 5, 10, 25, 50, 100].find((each) => each * cell >= room) ?? 100;
  const out: number[] = [];
  for (let layer = 0; layer < count - 1; layer += step) if ((count - 1 - layer) * cell >= room) out.push(layer);
  return [...out, count - 1];
}

/** Size of a block in the picture: `cell` along the layers' axis and `other` across it. */
export function blockSize(upright: boolean, high: number, wide: number, room: number): { cell: number; other: number } {
  const [tall, broad] = [MOST_HIGH / high, room / wide];
  const even = Math.min(MOST_CELL, tall, broad);
  const cell = Math.max(even, Math.min(LEAST_LAYER, upright ? tall : broad));
  return { cell, other: Math.min(cell, upright ? broad : tall) };
}

export type SilhouetteActions = {
  state(): SliceState | null;
  /** The layer pointed at, and the one of the block pointed at or selected; -1 for none. */
  marks(): { pointed: number; block: number };
  point(index: number): void;
  toggle(index: number): void;
  solo(index: number): void;
  /** Layers from one to another take this setting, and the rest the one in `before`. */
  paint(before: boolean[], from: number, to: number, visible: boolean): void;
};

export type SilhouettePicker = {
  el: HTMLElement;
  setBuild(blocks: Blocks | null, isEmpty: (state: string) => boolean): void;
  /** Follow the view, whose right is (x, z) on the ground. */
  look(x: number, z: number): void;
  draw(): void;
  /** Point again at what is under a resting pointer: the axis changed. */
  repoint(): void;
};

export function createSilhouette(actions: SilhouetteActions): SilhouettePicker {
  const el = document.createElement("div");
  el.className = "hud-silhouette";
  const canvas = document.createElement("canvas");
  canvas.tabIndex = 0;
  canvas.setAttribute("role", "slider");
  el.append(canvas);

  let build: { blocks: Blocks; isEmpty: (state: string) => boolean } | null = null;
  let right = { x: 1, z: 0 };
  let side: Side | null = null;
  /** Sides seen before, as pictures with a pixel for each block: shown, and the layer pointed at. */
  let pictures = new Map<string, { view: Silhouette; shown: HTMLCanvasElement; lit: HTMLCanvasElement }>();
  let inks = "";
  let pointer: { x: number; y: number } | null = null;
  /** Where the pointer lay when a key moved on from it. */
  let keyedAt: { x: number; y: number } | null = null;
  let press: { id: number; x: number; y: number; from: number; before: boolean[]; visible: boolean; dragged: boolean } | null = null;
  let place = { left: 0, cell: 1, wide: 1, high: 1 };

  function picture(ink: string): { view: Silhouette; shown: HTMLCanvasElement; lit: HTMLCanvasElement } {
    if (ink !== inks) pictures = new Map();
    inks = ink;
    const key = `${side!.across}${side!.flipped}`;
    const known = pictures.get(key);
    if (known) return known;
    const view = silhouetteOf(build!.blocks, build!.isEmpty, side!);
    const found = view.depth.filter((d) => d >= 0);
    let [near, far] = [Infinity, 0];
    for (const d of found) [near, far] = [Math.min(near, d), Math.max(far, d)];
    const paint = (color: string) => {
      const out = document.createElement("canvas");
      [out.width, out.height] = [view.wide, view.high];
      const g = out.getContext("2d")!;
      g.fillStyle = color;
      view.depth.forEach((d, i) => {
        if (d < 0) return;
        // What is further back is fainter, so a chimney or a porch stands out from the wall.
        g.globalAlpha = 1 - 0.6 * ((d - near) / Math.max(1, far - near));
        g.fillRect(i % view.wide, Math.floor(i / view.wide), 1, 1);
      });
      return out;
    };
    const made = { view, shown: paint(ink), lit: paint(`#${LAYER_COLOR.toString(16).padStart(6, "0")}`) };
    pictures.set(key, made);
    return made;
  }

  /** Where a layer lies along its axis in the picture, in blocks from the top or the left. */
  const spot = (index: number, count: number) => (side!.flipped || actions.state()!.axis === "y" ? count - 1 - index : index);

  function draw(): void {
    const state = actions.state();
    const room = el.clientWidth;
    if (!state || !build || !room) return;
    side = sideFor(state.axis, right, side);
    const style = getComputedStyle(el);
    const [ink, text, muted] = ["--gold", "--text", "--muted"].map((name) => style.getPropertyValue(name).trim());
    // Gold is itself a variable in some themes; the drawn colour is what counts.
    const { view, shown, lit } = picture(resolved(ink));
    const { width, height, length } = build.blocks;
    const upright = state.axis === "y";
    // For Y both sides count, so the panel holds still while the view turns.
    const { cell, other } = blockSize(upright, height, upright ? Math.max(width, length) : view.wide, room - GUTTER - 8);
    const [wide, high] = upright ? [view.wide * other, view.high * cell] : [view.wide * cell, view.high * other];
    const left = GUTTER + (room - GUTTER - 8 - wide) / 2;
    place = { left, cell, wide, high };
    const tall = Math.ceil(high + 8 + (upright ? 4 : FOOT));
    const dense = window.devicePixelRatio || 1;
    [canvas.width, canvas.height] = [Math.round(room * dense), Math.round(tall * dense)];
    canvas.style.height = `${tall}px`;
    const g = canvas.getContext("2d")!;
    g.scale(dense, dense);
    g.translate(0, 6);
    g.imageSmoothingEnabled = Math.min(cell, other) * dense < 1;
    const count = sliceCount(state);
    /** The strip of layers that start `from` blocks along and take `many`. */
    const strip = (from: number, many: number): [number, number, number, number] =>
      upright ? [left, from * cell, wide, many * cell] : [left + from * cell, 0, many * cell, high];
    const layer = (source: HTMLCanvasElement, from: number, many: number) => {
      const cut: [number, number, number, number] = upright ? [0, from, view.wide, many] : [from, 0, many, view.high];
      g.drawImage(source, ...cut, ...strip(from, many));
    };
    g.globalAlpha = 0.16;
    g.drawImage(shown, left, 0, wide, high);
    g.globalAlpha = 1;
    for (let from = 0; from < count; ) {
      const visible = (at: number) => isSliceVisible(state, upright || side!.flipped ? count - 1 - at : at);
      let to = from + 1;
      while (to < count && visible(to) === visible(from)) to++;
      if (visible(from)) layer(shown, from, to - from);
      from = to;
    }

    const { pointed, block } = actions.marks();
    const blue = `#${LAYER_COLOR.toString(16).padStart(6, "0")}`;
    if (pointed >= 0) {
      const at = spot(pointed, count);
      const [x, y, w, h] = strip(at, 1);
      // Never thinner than can be seen.
      const grow = Math.max(0, 2 - cell) / 2;
      g.fillStyle = blue;
      g.globalAlpha = 0.22;
      if (upright) g.fillRect(x - 6, y - grow, w + 12, h + 2 * grow);
      else g.fillRect(x - grow, y - 4, w + 2 * grow, h + 8);
      g.globalAlpha = isSliceVisible(state, pointed) ? 1 : 0.4;
      layer(lit, at, 1);
      g.globalAlpha = 1;
    }

    g.textBaseline = "middle";
    g.textAlign = upright ? "right" : "center";
    const middle = (index: number) => (spot(index, count) + 0.5) * cell + (upright ? 0 : left);
    const number = (index: number, color: string, bold: boolean) => {
      g.font = `${bold ? "700 12px" : "400 10px"} ${style.fontFamily}`;
      g.fillStyle = color;
      if (upright) g.fillText(String(index), left - 9, middle(index) + 0.5);
      else g.fillText(String(index), middle(index), high + 12);
    };
    const gap = upright ? 13 : 20;
    const said = [pointed, pointed === block ? -1 : block].filter((index) => index >= 0 && index < count);
    if (said.length > 1 && Math.abs(middle(said[0]) - middle(said[1])) < gap) said.pop();
    for (const index of numberedLayers(count, cell, gap)) if (said.every((other) => Math.abs(middle(other) - middle(index)) >= gap)) number(index, muted, false);
    for (const index of said) number(index, index === pointed ? blue : text, true);
    if (block >= 0 && block < count) {
      // An arrow at the layer of the block, which the picture itself doesn't show.
      const at = middle(block);
      g.fillStyle = text;
      g.beginPath();
      if (upright) [[left - 1, at], [left - 7, at - 3.5], [left - 7, at + 3.5]].forEach(([x, y]) => g.lineTo(x, y));
      else [[at, high + 1], [at - 3.5, high + 6], [at + 3.5, high + 6]].forEach(([x, y]) => g.lineTo(x, y));
      g.fill();
    }
    describe(state, pointed >= 0 ? pointed : Math.max(0, block));
  }

  const probe = document.createElement("i");
  probe.hidden = true;
  el.append(probe);
  function resolved(color: string): string {
    probe.style.color = color;
    return getComputedStyle(probe).color;
  }

  function describe(state: SliceState, index: number): void {
    const hint = `Point at a layer to see it in the build. Click to hide or show, drag for several, Alt+click for only that layer, ${state.axis === "y" ? "↑ and ↓" : "← and →"} for one at a time`;
    canvas.title = hint;
    canvas.setAttribute("aria-label", `${state.axis.toUpperCase()} layers`);
    canvas.setAttribute("aria-orientation", state.axis === "y" ? "vertical" : "horizontal");
    canvas.setAttribute("aria-valuemin", "0");
    canvas.setAttribute("aria-valuemax", String(sliceCount(state) - 1));
    canvas.setAttribute("aria-valuenow", String(index));
    canvas.setAttribute("aria-valuetext", `${sliceLabel(state.axis, index)}, ${isSliceVisible(state, index) ? "shown" : "hidden"}`);
  }

  /** The layer at a point of the page, or -1 well clear of the picture; while dragging, always the nearest. */
  function layerAt(x: number, y: number): number {
    const state = actions.state();
    if (!state || !side) return -1;
    const box = canvas.getBoundingClientRect();
    const count = sliceCount(state);
    const [right, down] = [x - box.left - place.left, y - box.top - 6];
    if (!press && (right < (state.axis === "y" ? -GUTTER : -BESIDE) || right > place.wide + BESIDE || down > place.high + FOOT + 6)) return -1;
    const along = state.axis === "y" ? down : right;
    return spot(Math.min(count - 1, Math.max(0, Math.floor(along / place.cell))), count);
  }

  canvas.addEventListener("pointerdown", (event) => {
    const state = actions.state();
    if (!state || event.button !== 0 || press) return;
    const from = layerAt(event.clientX, event.clientY);
    actions.point(from);
    if (from < 0) return;
    if (event.altKey) return actions.solo(from);
    canvas.setPointerCapture(event.pointerId);
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, from, before: [...state.layers[state.axis]], visible: !isSliceVisible(state, from), dragged: false };
  });
  canvas.addEventListener("pointermove", (event) => {
    if (press ? event.pointerId !== press.id : event.pointerType === "touch") return;
    pointer = { x: event.clientX, y: event.clientY };
    // A hand resting on the mouse doesn't undo what the arrow keys chose.
    if (keyedAt && Math.hypot(pointer.x - keyedAt.x, pointer.y - keyedAt.y) < DRAG_PX) return;
    keyedAt = null;
    const at = layerAt(event.clientX, event.clientY);
    if (press && (press.dragged ||= Math.hypot(event.clientX - press.x, event.clientY - press.y) >= DRAG_PX)) actions.paint(press.before, press.from, at, press.visible);
    canvas.style.cursor = at < 0 ? "default" : "";
    actions.point(at);
  });
  const release = (event: PointerEvent, click: boolean) => {
    if (event.pointerId !== press?.id) return;
    const { dragged, from } = press;
    press = null;
    if (click && !dragged) actions.toggle(from);
    if (event.pointerType === "touch" || !canvas.matches(":hover")) leave();
  };
  canvas.addEventListener("pointerup", (event) => release(event, true));
  canvas.addEventListener("pointercancel", (event) => release(event, false));
  const leave = () => {
    if (press) return;
    pointer = keyedAt = null;
    // The arrow keys are no longer for the layers.
    canvas.blur();
    actions.point(-1);
  };
  canvas.addEventListener("pointerleave", leave);
  canvas.addEventListener("blur", () => pointer || leave());

  // Before whatever else the arrow keys do, while the pointer or the focus is on the picture.
  document.addEventListener("keydown", (event) => {
    const state = actions.state();
    const focused = document.activeElement === canvas;
    if (!state || (!pointer && !focused) || !canvas.isConnected || event.ctrlKey || event.metaKey || event.altKey) return;
    const count = sliceCount(state);
    const { pointed, block } = actions.marks();
    const now = pointed >= 0 ? pointed : Math.max(0, block);
    const onward = side?.flipped ? -1 : 1;
    const steps: Record<string, number> = state.axis === "y" ? { ArrowUp: 1, ArrowDown: -1 } : { ArrowRight: onward, ArrowLeft: -onward };
    const to = event.key in steps ? now + steps[event.key]
      : !focused ? null
      : event.key === "PageUp" ? now + 10 : event.key === "PageDown" ? now - 10 : event.key === "Home" ? 0 : event.key === "End" ? count - 1 : null;
    if (to !== null) {
      keyedAt = pointer;
      actions.point(Math.min(count - 1, Math.max(0, to)));
    } else if (focused && (event.key === "Enter" || event.key === " ")) actions.toggle(now);
    else return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);

  new ResizeObserver(draw).observe(el);

  return {
    el,
    setBuild(blocks, isEmpty) {
      build = blocks && { blocks, isEmpty };
      pictures = new Map();
      side = null;
    },
    look(x, z) {
      right = { x, z };
      const state = actions.state();
      if (!state || !build || !side) return;
      const next = sideFor(state.axis, right, side);
      if (next.across !== side.across || next.flipped !== side.flipped) draw();
    },
    draw,
    repoint() {
      keyedAt = null;
      if (pointer) actions.point(layerAt(pointer.x, pointer.y));
      else if (document.activeElement !== canvas) actions.point(-1);
    },
  };
}
