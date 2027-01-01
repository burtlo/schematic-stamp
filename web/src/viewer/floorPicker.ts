/**
 * The floors of a house: a small bar under it to look inside, go up and down and see a plan, and a part of the right
 * panel with the house cut open, to pick a floor on and put right what was found by itself. What is put right holds for
 * every palette of the house, and is kept in this browser.
 */
import { mountFloorsPanel, type FloorsPanel } from "../book/floorsPanel";
import { icon } from "../icons/icons";
import type { Floor } from "./floors";
import type { HouseSide } from "./houseSide";

export type HouseFloors = { key: string; found: Floor[]; height: number; side: HouseSide };

export type FloorPicker = {
  /** Offer these floors; null takes the bar away. With `stay` the floor looked at stays open, as in another palette. */
  open: (house: HouseFloors | null, stay: boolean) => void;
  /** Where the floors go in the right panel. */
  mountPanel: (host: HTMLElement) => void;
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

/** The floors with one at another layer, or as near to it as the house and the floors next to it allow. */
export function placeFloor(floors: Floor[], at: number, base: number, height: number): Floor[] {
  const low = (floors[at - 1]?.base ?? 1 - LEAST_RISE) + LEAST_RISE;
  const high = (floors[at + 1]?.base ?? height) - LEAST_RISE;
  const to = Math.max(low, Math.min(high, base));
  return to === floors[at].base ? floors : floors.map((floor, i) => (i === at ? { ...floor, base: to } : floor));
}

/** One more floor halfway up the gap above `at`, or up the largest where that is too low; null where none fits. */
export function addFloor(floors: Floor[], at: number, height: number): { floors: Floor[]; at: number } | null {
  const gap = (i: number) => (floors[i + 1]?.base ?? height) - floors[i].base;
  const under = gap(at) >= 2 * LEAST_RISE ? at : floors.reduce((best, _, i) => (gap(i) > gap(best) ? i : best), 0);
  if (gap(under) < 2 * LEAST_RISE) return null;
  const taken = new Set(floors.map(({ name }) => name));
  let n = floors.length + 1;
  while (taken.has(String(n))) n++;
  const added = { base: floors[under].base + Math.round(gap(under) / 2), name: String(n) };
  return { floors: [...floors.slice(0, under + 1), added, ...floors.slice(under + 1)], at: under + 1 };
}

export function mountFloorPicker(after: HTMLElement, look: (floors: Floor[], at: number | null, plan: boolean, spread: boolean) => void, point: (floor: number | null) => void): FloorPicker {
  const root = document.createElement("section");
  root.id = "floor-picker";
  root.hidden = true;
  root.setAttribute("aria-label", "Look inside");
  after.after(root);
  let house: HouseFloors | null = null;
  let floors: Floor[] = [];
  let at: number | null = null;
  let plan = false;
  /** All floors side by side on the plan. */
  let spread = false;
  let panel: FloorsPanel | null = null;
  /** The floor to come back to. */
  let lastAt = 0;

  function paint(): void {
    root.hidden = !floors.length;
    root.classList.toggle("open", at !== null);
    const focused = root.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.role : undefined;
    root.innerHTML = at === null
      ? `<button type="button" class="floor-enter" data-role="enter" title="Lift off the roof and look inside (U)">${icon("house", 18)}<span>Look inside</span></button>`
      : `<div class="floor-row">
          <button type="button" data-role="leave" title="Put the roof back on and see the house from outside (U)">${icon("house", 18)}<span>Back outside</span></button>
          <span class="floor-list" role="group" aria-label="Floor">${floors.map(({ name }, i) => `<button type="button" data-role="floor-${i}" data-floor="${i}" aria-pressed="${i === at}" title="${esc(floorTitle(name))} (Page Up and Page Down)">${esc(name)}</button>`).join("")}</span>
          <button type="button" data-role="plan" aria-pressed="${plan}" title="Floor plan, from straight above (Y)">${icon("ruler", 18)}<span>Plan</span></button>
        </div>`;
    if (focused) root.querySelector<HTMLElement>(`[data-role="${focused}"]:not(:disabled)`)?.focus();
    panel?.show(house && at !== null ? { floors, at, side: house.side, spread: plan && spread, fixed: Boolean(readFixed()[house.key]), canAdd: addFloor(floors, at, house.height) !== null } : null);
  }

  function go(next: number | null, onPlan = plan): void {
    if (!floors.length) return;
    at = next === null ? null : Math.max(0, Math.min(floors.length - 1, next));
    plan = at !== null && onPlan;
    if (at !== null) lastAt = at;
    spread &&= plan && floors.length > 1;
    look(floors, at, plan, spread);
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

  // The first floor with a way in from the ground is usually the lowest.
  const start = () => go(Math.min(lastAt, floors.length - 1), false);

  root.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!button) return;
    if (button.dataset.floor) return go(Number(button.dataset.floor));
    const role = button.dataset.role;
    if (role === "enter") return start();
    if (at === null) return;
    if (role === "leave") go(null);
    else if (role === "plan") go(at, !plan);
  });
  root.addEventListener("pointerover", (event) => {
    const floor = (event.target as HTMLElement).closest<HTMLElement>("[data-floor]")?.dataset.floor;
    point(floor === undefined ? null : Number(floor));
  });
  root.addEventListener("pointerleave", () => point(null));

  return {
    open(next, stay) {
      const was = stay ? at : null;
      const wasPlan = plan;
      spread &&= was !== null;
      house = next;
      floors = (next && readFixed()[next.key]) ?? next?.found ?? [];
      if (!stay) lastAt = 0;
      at = null;
      plan = false;
      if (was !== null && floors[was]) go(was, wasPlan);
      else paint();
    },
    mountPanel(host) {
      panel = mountFloorsPanel(host, {
        pick: (floor) => go(floor),
        spread() {
          spread = !(plan && spread);
          go(at, true);
        },
        point,
        place: (all, floor, base) => placeFloor(all, floor, base, house!.height)[floor].base,
        move(floor, base) {
          const next = placeFloor(floors, floor, base, house!.height);
          if (next !== floors) fix(next, floor);
        },
        name: (name) => at !== null && fix(floors.map((floor, i) => (i === at ? { ...floor, name } : floor)), at),
        add() {
          const next = at !== null && addFloor(floors, at, house!.height);
          if (next) fix(next.floors, next.at);
        },
        remove: () => at !== null && floors.length > 1 && fix(floors.filter((_, i) => i !== at), Math.max(0, at - 1)),
        reset: () => at !== null && fix(null, at),
        title: floorTitle,
      });
      paint();
    },
    toggle: () => (at === null ? floors.length && start() : go(null)),
    goTo: (floor) => go(floor),
    step: (by) => at !== null && go(at + by),
    togglePlan: () => at !== null && go(at, !plan),
    at: () => at,
  };
}
