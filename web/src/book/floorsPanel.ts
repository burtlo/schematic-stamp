/** The floors of a house, drawn on it cut open: click one to go there, or change them, by dragging their lines up and down. */
import type { Floor } from "../viewer/floors";
import { BEYOND, type HouseSide } from "../viewer/houseSide";

export type FloorsInfo = { floors: Floor[]; at: number; side: HouseSide; /** Whether all are laid out side by side. */ spread: boolean; /** Whether they were changed by hand. */ fixed: boolean; canAdd: boolean };

export type FloorsActions = {
  pick: (floor: number) => void;
  /** Lay all floors out side by side, or show one again. */
  spread: () => void;
  /** Point a floor out in the house, or none. */
  point: (floor: number | null) => void;
  /** The layer nearest to one asked for that a floor can go to. */
  place: (floors: Floor[], floor: number, base: number) => number;
  move: (floor: number, base: number) => void;
  /** About the floor looked at. */
  name: (name: string) => void;
  add: () => void;
  remove: () => void;
  reset: () => void;
  title: (name: string) => string;
};

export type FloorsPanel = { show: (info: FloorsInfo | null) => void };

/** The drawing is no higher than this, in px, and leaves this much beside it for the names. */
const HIGHEST = 168;
const FOR_NAMES = 96;
const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

export function mountFloorsPanel(root: HTMLElement, actions: FloorsActions): FloorsPanel {
  root.innerHTML = `
    <p><span>Floors</span><button type="button" class="link" data-floors="spread"></button><button type="button" class="link" data-floors="change" aria-expanded="false">Change floors</button></p>
    <div class="house-side"><canvas aria-hidden="true"></canvas><div class="side-floors" role="group" aria-label="Floors of this house"></div></div>
    <div class="floor-change" hidden>
      <p class="meta">Drag a line to where the floor is.</p>
      <label>Name <input type="text" maxlength="16" aria-label="Name of this floor" autocomplete="off" spellcheck="false"></label>
      <button type="button" data-floors="add">Add a floor</button>
      <button type="button" data-floors="remove">Remove this floor</button>
      <button type="button" class="link" data-floors="reset">As found</button>
    </div>`;
  const canvas = root.querySelector("canvas")!;
  const drawing = root.querySelector<HTMLElement>(".house-side")!;
  const bands = root.querySelector<HTMLElement>(".side-floors")!;
  const tools = root.querySelector<HTMLElement>(".floor-change")!;
  const input = root.querySelector("input")!;
  const button = (what: string) => root.querySelector<HTMLButtonElement>(`[data-floors="${what}"]`)!;
  let info: FloorsInfo | null = null;
  let drawn: HouseSide | null = null;
  let changing = false;
  let drag: { floor: number; base: number } | null = null;

  function drawSide({ width, height, cells }: HouseSide): void {
    [canvas.width, canvas.height] = [width, height];
    const g = canvas.getContext("2d")!;
    const fg = getComputedStyle(root).getPropertyValue("--fg-rgb") || "255, 255, 255";
    cells.forEach((cell, i) => {
      if (!cell) return;
      g.fillStyle = `rgba(${fg}, ${cell === BEYOND ? 0.13 : 0.5})`;
      g.fillRect(i % width, Math.floor(i / width), 1, 1);
    });
  }

  const share = (layers: number) => `${((100 * layers) / info!.side.height).toFixed(3)}%`;
  function paint(): void {
    root.hidden = !info;
    if (!info) return;
    const { floors, at, side, spread, fixed, canAdd } = info;
    if (drawn !== side) drawSide((drawn = side));
    const wide = (root.clientWidth || 330) - FOR_NAMES;
    const scale = Math.min(HIGHEST / side.height, wide / side.width);
    drawing.style.height = `${Math.round(side.height * scale)}px`;
    canvas.style.width = `${Math.round(side.width * scale)}px`;
    const focused = bands.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset : null;
    bands.innerHTML = floors.map(({ base, name }, i) => {
      const to = floors[i + 1]?.base ?? side.height;
      return `<button type="button" data-side="${i}" aria-pressed="${i === at}" style="bottom: ${share(base)}; height: ${share(to - base)}"><span>${esc(actions.title(name))}</span></button>`;
    }).join("") + (changing ? floors.map(({ base, name }, i) => `<i class="floor-line" role="slider" tabindex="0" data-line="${i}" aria-orientation="vertical" aria-label="Height of ${esc(actions.title(name))}" aria-valuemin="1" aria-valuemax="${side.height}" aria-valuenow="${base}" style="bottom: ${share(base)}"><b>${base}</b></i>`).join("") : "");
    if (focused) bands.querySelector<HTMLElement>(focused.line ? `[data-line="${focused.line}"]` : `[data-side="${focused.side}"]`)?.focus({ preventScroll: true });
    tools.hidden = !changing;
    button("spread").hidden = floors.length < 2;
    button("spread").textContent = spread ? "One at a time" : "Side by side";
    button("spread").title = spread ? "Show only the plan of this floor" : "Lay the plans of all floors out next to each other";
    button("change").textContent = changing ? "Done" : "Change floors";
    button("change").setAttribute("aria-expanded", String(changing));
    input.value = floors[at].name;
    button("add").disabled = !canAdd;
    button("remove").disabled = floors.length < 2;
    button("reset").hidden = !fixed;
  }

  root.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const does = target.closest<HTMLElement>("[data-floors]")?.dataset.floors;
    const side = target.closest<HTMLElement>("[data-side]")?.dataset.side;
    if (side) actions.pick(Number(side));
    if (does === "change") {
      changing = !changing;
      paint();
    }
    if (does === "spread") actions.spread();
    if (does === "add") actions.add();
    if (does === "remove") actions.remove();
    if (does === "reset") actions.reset();
  });
  bands.addEventListener("pointerover", (event) => {
    const side = (event.target as HTMLElement).closest<HTMLElement>("[data-side]")?.dataset.side;
    actions.point(side === undefined ? null : Number(side));
  });
  bands.addEventListener("pointerleave", () => actions.point(null));

  const lineOf = (target: EventTarget | null) => (target as HTMLElement | null)?.closest<HTMLElement>("[data-line]") ?? null;
  bands.addEventListener("pointerdown", (event) => {
    const line = lineOf(event.target);
    if (!line || event.button !== 0 || !info) return;
    event.preventDefault();
    line.focus({ preventScroll: true });
    line.setPointerCapture(event.pointerId);
    drag = { floor: Number(line.dataset.line), base: info.floors[Number(line.dataset.line)].base };
  });
  bands.addEventListener("pointermove", (event) => {
    if (!drag || !info) return;
    const { bottom, height } = bands.getBoundingClientRect();
    drag.base = actions.place(info.floors, drag.floor, Math.round(((bottom - event.clientY) / height) * info.side.height));
    const line = bands.querySelector<HTMLElement>(`[data-line="${drag.floor}"]`)!;
    line.style.bottom = share(drag.base);
    line.querySelector("b")!.textContent = String(drag.base);
  });
  const letGo = (keep: boolean) => {
    if (!drag) return;
    const { floor, base } = drag;
    drag = null;
    if (keep) actions.move(floor, base);
    paint();
  };
  bands.addEventListener("pointerup", () => letGo(true));
  bands.addEventListener("pointercancel", () => letGo(false));
  bands.addEventListener("keydown", (event) => {
    const line = lineOf(event.target);
    const by = { ArrowUp: 1, ArrowDown: -1 }[event.key];
    if (!line || !by || !info) return;
    event.preventDefault();
    event.stopPropagation();
    const floor = Number(line.dataset.line);
    actions.move(floor, info.floors[floor].base + by);
  });
  input.addEventListener("change", () => {
    const name = input.value.trim();
    if (name) actions.name(name);
    else paint();
  });
  // Done with the name, so the next key is a shortcut again.
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== "Escape") return;
    event.stopPropagation();
    if (event.key === "Escape") input.value = info!.floors[info!.at].name;
    input.blur();
  });

  return {
    show(next) {
      if (!next) changing = false;
      info = next;
      paint();
    },
  };
}
