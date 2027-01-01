import { animateResize } from "./panelMotion";
import { setupDragToToggle } from "./dragToToggle";
import type { Layer } from "./layerOutline";
import {
  carriedLayers,
  dragRange,
  SLICE_AXES,
  createSliceState,
  hiddenSlices,
  isSliceVisible,
  nextAxis,
  rememberSlices,
  setSliceVisible,
  sliceIndices,
  sliceLabel,
  soloLayers,
  type SliceAxis,
  type SliceMemory,
  type SliceState,
} from "./slices";

type Size = { width: number; height: number; length: number };

export type SlicesPanelHandle = {
  setVolume: (volume: Size | null) => void;
  state: () => SliceState | null;
  /** Switch to the next axis: Y, X, Z. */
  toggleAxis: () => void;
  /** Mark the layers a block is in, one on each axis; null for none. `held` for the selected block, not one only pointed at. */
  mark: (block: Record<SliceAxis, number> | null, held: boolean) => void;
  /** Show every layer again, on every axis. */
  showAll: () => void;
  dispose: () => void;
};

const AXIS_TITLES: Record<SliceAxis, string> = {
  y: "Layers by height, 0 at the bottom (V switches)",
  x: "Layers east to west (V switches)",
  z: "Layers front to back (V switches)",
};

/**
 * Layers as a grid of numbered squares, one per layer of the chosen axis. Click a square to hide
 * or show that layer, drag across squares to paint them all the same way, or Alt+click to show
 * only that layer (again to go back), as in the character editor. What is hidden stays
 * hidden when another stamp opens, until the page closes.
 */
export function mountSlicesPanel(parent: HTMLElement, onChange: () => void, onPoint: (layer: Layer | null) => void): SlicesPanelHandle {
  let state: SliceState | null = null;
  let marked: Record<SliceAxis, number> | null = null;
  let markHeld = false;
  let pointed: Layer | null = null;
  let memory: SliceMemory = { y: [], x: [], z: [] };
  /** A layer shown alone by Alt+click, per axis, and the layers to go back to. */
  let solos: Partial<Record<SliceAxis, { index: number; before: boolean[] }>> = {};

  const group = document.createElement("div");
  group.innerHTML = `
    <section class="hud-slices" id="hud-slices" hidden aria-label="Layers">
      <h3><span class="hud-slices-title">Layers <small id="hud-volume" title="Width × height × length"></small></span>
        <span class="hud-slice-axis" role="group" aria-label="Cut layers along">
          ${SLICE_AXES.map(
            (axis) =>
              `<button type="button" class="hud-slice-axis-btn" data-axis="${axis}" aria-pressed="false" title="${AXIS_TITLES[axis]}">${axis.toUpperCase()}</button>`,
          ).join("")}
        </span>
        <button type="button" class="hud-slice-all" id="hud-slice-all" title="Show every layer again">All</button>
      </h3>
      <div class="hud-slice-scroll">
        <div class="hud-slice-list" id="hud-slice-list" role="group" aria-label="Layers to show"></div>
      </div>
    </section>
  `;
  const panel = group.querySelector<HTMLElement>("#hud-slices")!;
  const list = group.querySelector<HTMLElement>("#hud-slice-list")!;
  const allButton = group.querySelector<HTMLButtonElement>("#hud-slice-all")!;
  parent.prepend(panel);

  function syncAxisButtons(): void {
    const axis = state?.axis ?? "y";
    panel.querySelectorAll<HTMLButtonElement>(".hud-slice-axis-btn").forEach((btn) => {
      const active = btn.dataset.axis === axis;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  /** Reuse the squares already there and only add or drop the difference, so the grid changes in place. */
  function renderList(): void {
    const current = state;
    if (!current) {
      list.replaceChildren();
      point(null);
      return;
    }
    list.dataset.axis = current.axis;
    // Counting down, so hiding squares in reading order takes the build apart from the top.
    const indices = [...sliceIndices(current)].reverse();
    while (list.childElementCount > indices.length) list.lastElementChild!.remove();
    while (list.childElementCount < indices.length) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "hud-slice entering";
      btn.addEventListener("animationend", () => btn.classList.remove("entering"), { once: true });
      list.append(btn);
    }
    indices.forEach((index, position) => {
      const btn = list.children[position] as HTMLButtonElement;
      btn.dataset.index = String(index);
      btn.title = `${sliceLabel(current.axis, index)}: click to hide or show, drag for several, Alt+click for only this layer`;
      btn.setAttribute("aria-label", sliceLabel(current.axis, index));
      if (btn.textContent !== String(index)) btn.textContent = String(index);
    });
    syncSliceButtons();
    syncMark();
    // The square under the pointer may stand for another layer now.
    if (pointed) point(list.querySelector(".hud-slice:hover, .hud-slice:focus-visible"));
  }

  /** Point out the layer of a square in the view; null for none. */
  function point(square: Element | null): void {
    const index = square instanceof HTMLElement ? Number(square.dataset.index) : -1;
    if (!state || index < 0 || index >= state.layers[state.axis].length) {
      if (pointed) onPoint((pointed = null));
      return;
    }
    if (pointed?.axis === state.axis && pointed.index === index) return;
    onPoint((pointed = { axis: state.axis, index }));
  }

  /** Mark the block's layer on this axis; a long list scrolls to the selected block's, but keeps still while pointing. */
  function syncMark(): void {
    const index = state && marked ? marked[state.axis] : -1;
    list.querySelectorAll<HTMLButtonElement>(".hud-slice").forEach((btn) => {
      const here = Number(btn.dataset.index) === index;
      const holds = here && markHeld;
      btn.classList.toggle("points-block", here && !markHeld);
      btn.classList.toggle("holds-block", holds);
      if (!holds) return btn.removeAttribute("aria-description");
      btn.setAttribute("aria-description", "The selected block is in this layer");
      btn.scrollIntoView({ block: "nearest" });
    });
  }

  function syncSliceButtons(): void {
    const current = state;
    if (!current) return;
    list.querySelectorAll<HTMLButtonElement>(".hud-slice").forEach((btn) => {
      const visible = isSliceVisible(current, Number(btn.dataset.index));
      btn.classList.toggle("hidden", !visible);
      btn.setAttribute("aria-pressed", visible ? "true" : "false");
    });
    allButton.disabled = hiddenSlices(current).length === 0;
  }

  function setAxis(axis: SliceAxis): void {
    if (!state || state.axis === axis) return;
    const from = panel.getBoundingClientRect().height;
    state.axis = axis;
    syncAxisButtons();
    renderList();
    animateResize(panel, from);
    onChange();
  }

  function applyVisible(index: number, visible: boolean): void {
    if (!state || !setSliceVisible(state, index, visible)) return;
    syncSliceButtons();
    onChange();
  }

  function showAll(): void {
    if (!state) return;
    memory[state.axis] = [];
    delete solos[state.axis];
    if (!hiddenSlices(state).length) return;
    state.layers[state.axis] = state.layers[state.axis].map(() => true);
    syncSliceButtons();
    onChange();
  }

  function soloLayer(index: number): void {
    if (!state) return;
    const axis = state.axis;
    const count = state.layers[axis].length;
    const solo = solos[axis];
    if (solo?.index === index) {
      memory[axis] = solo.before;
      delete solos[axis];
    } else {
      solos[axis] = { index, before: solo?.before ?? rememberSlices(memory, state)[axis] };
      memory[axis] = soloLayers(index, count);
    }
    state.layers[axis] = carriedLayers(memory[axis], count);
    syncSliceButtons();
    onChange();
  }

  panel.querySelectorAll<HTMLButtonElement>(".hud-slice-axis-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const axis = btn.dataset.axis as SliceAxis;
      if (SLICE_AXES.includes(axis)) setAxis(axis);
    });
  });
  allButton.addEventListener("click", showAll);

  list.addEventListener("click", (event) => {
    const btn = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>(".hud-slice");
    if (!btn || !state) return;
    const index = Number(btn.dataset.index);
    if (!Number.isInteger(index)) return;
    if (event.altKey) soloLayer(index);
    else applyVisible(index, !isSliceVisible(state, index));
  });

  const squareOf = (event: Event) => (event.target as HTMLElement).closest(".hud-slice");
  list.addEventListener("pointerover", (event) => {
    // A finger has nothing to point with, and between two squares the last one stays.
    const square = squareOf(event);
    if (square && event.pointerType !== "touch") point(square);
  });
  list.addEventListener("pointerleave", () => point(null));
  list.addEventListener("focusin", (event) => {
    const square = squareOf(event);
    if (square?.matches(":focus-visible")) point(square);
  });
  list.addEventListener("focusout", () => point(list.querySelector(".hud-slice:hover")));

  // A drag works like selecting text: layers between where it started and the square under the
  // pointer take the drag's setting, and the rest go back to how they were when it began. So
  // reaching 12 from 7 covers 8 to 11 even where the grid wraps, and walking back undoes overshoot.
  let dragFrom: number | null = null;
  let dragStart: boolean[] = [];
  list.addEventListener("pointerdown", (event) => {
    const btn = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>(".hud-slice");
    dragFrom = btn && state ? Number(btn.dataset.index) : null;
    dragStart = state ? [...state.layers[state.axis]] : [];
  });
  const stopDrag = setupDragToToggle(list, {
    itemSelector: ".hud-slice",
    getKey: (el) => el.dataset.index ?? null,
    getValue: (key) => (state ? isSliceVisible(state, Number(key)) : true),
    setValue: (key, value) => {
      const to = Number(key);
      const from = dragFrom ?? to;
      dragRange(dragStart, from, to, value).forEach((visible, index) => applyVisible(index, visible));
    },
  });

  return {
    setVolume(volume) {
      if (state) memory = rememberSlices(memory, state);
      if (!volume || volume.width <= 0 || volume.height <= 0 || volume.length <= 0) {
        state = null;
        panel.hidden = true;
        renderList();
        return;
      }
      const axis = state?.axis ?? "y";
      const from = panel.hidden ? null : panel.getBoundingClientRect().height;
      state = createSliceState(volume, axis, memory);
      panel.hidden = false;
      panel.querySelector("#hud-volume")!.textContent = `${volume.width}×${volume.height}×${volume.length}`;
      syncAxisButtons();
      renderList();
      if (from !== null) animateResize(panel, from);
    },
    state: () => state,
    mark(block, held) {
      if (held === markHeld && SLICE_AXES.every((axis) => block?.[axis] === marked?.[axis])) return;
      marked = block && { x: block.x, y: block.y, z: block.z };
      markHeld = held;
      syncMark();
    },
    toggleAxis() {
      if (state) setAxis(nextAxis(state.axis));
    },
    showAll() {
      memory = { y: [], x: [], z: [] };
      solos = {};
      if (!state) return;
      for (const axis of SLICE_AXES) state.layers[axis] = state.layers[axis].map(() => true);
      syncSliceButtons();
      onChange();
    },
    dispose() {
      stopDrag();
      panel.remove();
    },
  };
}
