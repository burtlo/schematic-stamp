import { animateResize } from "./panelMotion";
import { setupDragToToggle } from "./dragToToggle";
import { createSaveForm } from "../book/saveForm";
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

/** What saving the layers shown would make: a suggested name and what to know first, or why it can't be done. */
export type LayerSave = { name: string; note: string } | { problem: string };

export type SlicesPanelHandle = {
  /** Offer to save the layers shown as a new stamp; null (nothing hidden) puts the offer away. */
  offerSave: (save: LayerSave | null) => void;
  setVolume: (volume: Size | null) => void;
  state: () => SliceState | null;
  /** Switch to the next axis: Y, X, Z. */
  toggleAxis: () => void;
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
 * hidden when another stamp opens, until the page closes. While some are hidden, the ones shown can be
 * saved as a stamp of their own; `onSave` rejects with a message to show.
 */
export function mountSlicesPanel(parent: HTMLElement, onChange: () => void, onSave: (name: string) => Promise<void>): SlicesPanelHandle {
  let state: SliceState | null = null;
  let memory: SliceMemory = { y: [], x: [], z: [] };
  /** A layer shown alone by Alt+click, per axis, and the layers to go back to. */
  let solos: Partial<Record<SliceAxis, { index: number; before: boolean[] }>> = {};

  const group = document.createElement("div");
  group.innerHTML = `
    <section class="hud-slices" id="hud-slices" hidden aria-label="Layers">
      <h3><span class="hud-slices-title">Layers</span>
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
      <div class="hud-layer-save" hidden>
        <button type="button" class="solid-act" id="hud-layer-save" title="Keep only the layers shown, as a stamp of its own">Save shown layers as new</button>
        <p class="meta" role="status"></p>
      </div>
    </section>
  `;
  const panel = group.querySelector<HTMLElement>("#hud-slices")!;
  const list = group.querySelector<HTMLElement>("#hud-slice-list")!;
  const allButton = group.querySelector<HTMLButtonElement>("#hud-slice-all")!;
  const saveRow = group.querySelector<HTMLElement>(".hud-layer-save")!;
  const saveButton = saveRow.querySelector("button")!;
  const saveProblem = saveRow.querySelector("p")!;
  const saveForm = createSaveForm("hud-layer-name", onSave);
  let save: LayerSave | null = null;
  saveRow.append(saveForm.form);
  saveButton.addEventListener("click", () => {
    if (!saveForm.form.hidden || !save || "problem" in save) saveForm.close();
    else saveForm.open(save.name, save.note);
  });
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
      return;
    }
    list.dataset.axis = current.axis;
    const indices = sliceIndices(current);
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
    offerSave(next) {
      save = next;
      saveRow.hidden = !next;
      const problem = next && "problem" in next ? next.problem : "";
      saveProblem.textContent = problem;
      saveButton.hidden = Boolean(problem);
      if (!next || "problem" in next) saveForm.close();
      else saveForm.suggest(next.name, next.note);
    },
    setVolume(volume) {
      saveForm.close();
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
      syncAxisButtons();
      renderList();
      if (from !== null) animateResize(panel, from);
    },
    state: () => state,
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
