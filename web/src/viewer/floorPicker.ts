/**
 * The bar under a house: look inside, choose a floor, see it as a plan, and put right what was found by itself.
 * What is put right holds for every palette of the house, and is kept in this browser.
 */
import { icon } from "../icons/icons";
import type { Floor } from "./floors";

export type HouseFloors = { key: string; found: Floor[]; height: number };

export type FloorPicker = {
  /** Offer these floors; null takes the bar away. With `stay` the floor looked at stays open, as in another palette. */
  open: (house: HouseFloors | null, stay: boolean) => void;
  /** Look inside, or at the whole house again. */
  toggle: () => void;
  step: (by: 1 | -1) => void;
  /** Go to a floor by its number. */
  goTo: (floor: number) => void;
  togglePlan: () => void;
  /** The floor looked at, or null. */
  at: () => number | null;
};

const FLOORS_KEY = "stamp-book:floors";
/** The least height of a floor, so two never share a layer one stands in. */
const LEAST_RISE = 2;

const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

/** A floor's name in a sentence: "Floor 2", or the one given to it. */
export const floorTitle = (name: string): string => (/^\d+$/.test(name) ? `Floor ${name}` : name);

function readFixed(): Record<string, Floor[]> {
  try {
    const raw = JSON.parse(localStorage.getItem(FLOORS_KEY) || "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

/** Move a floor by a layer, if it stays inside the house and clear of the floors next to it. */
export function moveFloor(floors: Floor[], at: number, by: number, height: number): Floor[] | null {
  const base = floors[at].base + by;
  if (base < (floors[at - 1]?.base ?? 1 - LEAST_RISE) + LEAST_RISE || base > (floors[at + 1]?.base ?? height) - LEAST_RISE) return null;
  return floors.map((floor, i) => (i === at ? { ...floor, base } : floor));
}

/** Put a floor in the largest gap above `at`, halfway up, or null where none fits. */
export function addFloor(floors: Floor[], at: number, height: number): Floor[] | null {
  const from = floors[at].base;
  const to = floors[at + 1]?.base ?? height;
  const base = Math.round((from + to) / 2);
  if (base - from < LEAST_RISE || to - base < LEAST_RISE) return null;
  const taken = new Set(floors.map(({ name }) => name));
  let n = floors.length + 1;
  while (taken.has(String(n))) n++;
  return [...floors.slice(0, at + 1), { base, name: String(n) }, ...floors.slice(at + 1)];
}

export function mountFloorPicker(after: HTMLElement, look: (floors: Floor[], at: number | null, plan: boolean) => void, point: (floor: number | null) => void): FloorPicker {
  const root = document.createElement("section");
  root.id = "floor-picker";
  root.hidden = true;
  root.setAttribute("aria-label", "Look inside");
  after.after(root);
  let house: HouseFloors | null = null;
  let floors: Floor[] = [];
  let at: number | null = null;
  let plan = false;
  let fixing = false;
  /** The floor to come back to. */
  let lastAt = 0;

  function paint(): void {
    root.hidden = !floors.length;
    root.classList.toggle("open", at !== null);
    const focused = root.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.role : undefined;
    if (at === null) {
      root.innerHTML = `<button type="button" class="floor-enter" data-role="enter" title="Lift off the roof and look inside (U)">${icon("house", 18)}<span>Look inside</span></button>`;
    } else {
      const floor = floors[at];
      root.innerHTML = `
        ${fixing ? `<div class="floor-fix" role="group" aria-label="Change this floor">
          <label>Name <input type="text" maxlength="16" value="${esc(floor.name)}" data-role="name" aria-label="Name of this floor"></label>
          <span class="floor-level">Floor height <button type="button" data-role="lower" title="One block lower" aria-label="One block lower" ${moveFloor(floors, at, -1, house!.height) ? "" : "disabled"}>−</button><b>${floor.base}</b><button type="button" data-role="higher" title="One block higher" aria-label="One block higher" ${moveFloor(floors, at, 1, house!.height) ? "" : "disabled"}>+</button></span>
          <button type="button" data-role="add" ${addFloor(floors, at, house!.height) ? "" : "disabled"}>Add one above</button>
          <button type="button" data-role="remove" ${floors.length > 1 ? "" : "disabled"}>Remove</button>
          <button type="button" data-role="reset" ${readFixed()[house!.key] ? "" : "disabled"}>As found</button>
        </div>` : ""}
        ${plan ? `<p class="floor-key"><i class="key-window"></i>Window<i class="key-door"></i>Door<i class="key-space"></i>Open floor, in blocks. Point at a spot to see what fits there</p>` : ""}
        <div class="floor-row">
          <button type="button" data-role="leave" title="See the whole house again (U)">${icon("house", 18)}<span>Whole house</span></button>
          <span class="floor-list" role="group" aria-label="Floor">${floors.map(({ name }, i) => `<button type="button" data-role="floor-${i}" data-floor="${i}" aria-pressed="${i === at}" title="${esc(floorTitle(name))} (Page Up and Page Down)">${esc(name)}</button>`).join("")}</span>
          <button type="button" data-role="plan" aria-pressed="${plan}" title="Floor plan, from straight above (Y)">${icon("ruler", 18)}<span>Plan</span></button>
          <button type="button" class="floor-pencil" data-role="fix" aria-pressed="${fixing}" title="Change the floors, if one was found wrong" aria-label="Change the floors">${icon("pencil", 16)}</button>
        </div>`;
    }
    if (focused) root.querySelector<HTMLElement>(`[data-role="${focused}"]:not(:disabled)`)?.focus();
  }

  function go(next: number | null, onPlan = plan): void {
    if (!floors.length) return;
    at = next === null ? null : Math.max(0, Math.min(floors.length - 1, next));
    plan = at !== null && onPlan;
    if (at === null) fixing = false;
    else lastAt = at;
    look(floors, at, plan);
    paint();
  }

  function fix(next: Floor[] | null, there: number): void {
    if (!house) return;
    const all = readFixed();
    if (next) all[house.key] = next;
    else delete all[house.key];
    try {
      localStorage.setItem(FLOORS_KEY, JSON.stringify(all));
    } catch {
      /* holds for this visit */
    }
    floors = next ?? house.found;
    go(there);
  }

  const start = () => {
    // The first floor with a way in from the ground is usually the lowest.
    go(Math.min(lastAt, floors.length - 1), false);
  };

  root.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!button) return;
    if (button.dataset.floor) return go(Number(button.dataset.floor));
    const role = button.dataset.role;
    if (role === "enter") return start();
    if (at === null) return;
    if (role === "leave") go(null);
    else if (role === "plan") go(at, !plan);
    else if (role === "fix") {
      fixing = !fixing;
      paint();
    } else if (role === "lower") fix(moveFloor(floors, at, -1, house!.height), at);
    else if (role === "higher") fix(moveFloor(floors, at, 1, house!.height), at);
    else if (role === "add") fix(addFloor(floors, at, house!.height), at + 1);
    else if (role === "remove") fix(floors.filter((_, i) => i !== at), Math.max(0, at - 1));
    else if (role === "reset") fix(null, at);
  });
  root.addEventListener("pointerover", (event) => {
    const floor = (event.target as HTMLElement).closest<HTMLElement>("[data-floor]")?.dataset.floor;
    point(floor === undefined ? null : Number(floor));
  });
  root.addEventListener("pointerleave", () => point(null));
  root.addEventListener("change", (event) => {
    const input = event.target as HTMLInputElement;
    if (input.dataset.role !== "name" || at === null) return;
    const name = input.value.trim();
    if (name) fix(floors.map((floor, i) => (i === at ? { ...floor, name } : floor)), at);
    else input.value = floors[at].name;
  });

  return {
    open(next, stay) {
      const was = stay ? at : null;
      const wasPlan = plan;
      house = next;
      floors = (next && readFixed()[next.key]) ?? next?.found ?? [];
      if (!stay) lastAt = 0;
      at = null;
      plan = fixing = false;
      if (was !== null && floors[was]) go(was, wasPlan);
      else if (!stay || !floors.length) paint();
      else paint();
    },
    toggle: () => (at === null ? floors.length && start() : go(null)),
    goTo: (floor) => go(floor),
    step: (by) => at !== null && go(at + by),
    togglePlan: () => at !== null && go(at, !plan),
    at: () => at,
  };
}
