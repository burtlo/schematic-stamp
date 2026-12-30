import { icon } from "../icons/icons";

/** A stamp that was opened, and where in the library that was. */
export type Stop = { id: string; tab: string; search: string };

type Kept = { stops: Stop[]; at: number };

const TRAIL_KEY = "schematic-stamp-trail";
/** Arrow keys walk past stamps; one looked at for less than this is not a place to go back to. */
const PASSING_MS = 1000;
/** Browsers forget the oldest of about 50 places. */
const REACH = 45;

export type StampHistory = {
  /** The stamp and place now shown: another build is a new stop, anything else belongs to the one it is at. */
  record: (here: Stop, hash: string, passing?: boolean) => void;
  /** Where back (-1) or forward (1) leads, or null. */
  next: (way: -1 | 1) => Stop | null;
  go: (way: -1 | 1) => void;
  /** The browser moved. Returns the stop it is at now, or null for an address that was typed or pasted. */
  arrived: () => Stop | null;
};

export type HistoryPorts = {
  history: Pick<History, "state" | "pushState" | "replaceState" | "go">;
  /** Kept with the browser tab, so a reload does not lose the way back. */
  storage: Pick<Storage, "getItem" | "setItem">;
  /** This page was loaded again rather than opened anew. */
  reloaded: boolean;
  known: (id: string) => boolean;
  /** Two palettes of one build are the same place. */
  sameBuild: (a: string, b: string) => boolean;
  onChange: () => void;
  now: () => number;
};

function readTrail(storage: HistoryPorts["storage"]): Kept | null {
  try {
    const kept = JSON.parse(storage.getItem(TRAIL_KEY) ?? "null") as Kept | null;
    return Array.isArray(kept?.stops) && kept.stops[kept.at] ? kept : null;
  } catch {
    return null;
  }
}

/** Every stamp opened is a place in the browser's own history, so its Back and Forward work as well as the buttons here. */
export function createStampHistory({ history, storage, reloaded, known, sameBuild, onChange, now }: HistoryPorts): StampHistory {
  const empty = (): Stop => ({ id: "", tab: "", search: "" });
  const stopOf = (state: unknown): number => {
    const stop = (state as { stop?: unknown } | null)?.stop;
    return typeof stop === "number" ? stop : -1;
  };
  let stops: Stop[] = [empty()];
  let at = 0;
  let passedAt = -Infinity;

  const kept = readTrail(storage);
  if (kept?.stops[stopOf(history.state)]) {
    stops = kept.stops;
    at = stopOf(history.state);
  } else if (kept && reloaded) {
    // Loaded again on a stamp that was just saved or brought in.
    stops = [...kept.stops.slice(0, kept.at + 1), empty()];
    at = kept.at + 1;
  }

  function keep(): void {
    try {
      storage.setItem(TRAIL_KEY, JSON.stringify({ stops, at }));
    } catch {
      // Full or blocked: the way back lasts until the page is loaded again.
    }
    onChange();
  }

  function find(way: -1 | 1): number {
    for (let i = at + way; stops[i] && i >= stops.length - REACH; i += way) {
      if (known(stops[i].id) && stops[i].id !== stops[at].id) return i;
    }
    return -1;
  }

  return {
    record(here, hash, passing = false) {
      const { id } = stops[at];
      const hurried = passing && now() - passedAt < PASSING_MS;
      if (id && here.id && id !== here.id && !hurried && !sameBuild(id, here.id)) {
        stops = [...stops.slice(0, at + 1), here];
        at += 1;
        history.pushState({ stop: at }, "", hash);
      } else {
        if (here.id && id !== here.id) stops[at] = here;
        history.replaceState({ stop: at }, "", hash);
      }
      if (id !== here.id) passedAt = passing ? now() : -Infinity;
      keep();
    },
    next: (way) => stops[find(way)] ?? null,
    go(way) {
      const to = find(way);
      if (to >= 0) history.go(to - at);
    },
    arrived() {
      passedAt = -Infinity;
      const stop = stopOf(history.state);
      if (stops[stop]) {
        at = stop;
        keep();
        return stops[at];
      }
      stops = [...stops.slice(0, at + 1), empty()];
      at += 1;
      history.replaceState({ stop: at }, "");
      return null;
    },
  };
}

/** Back and Forward, which say where they lead. Returns what paints them. */
export function mountBackForward(host: HTMLElement, trail: StampHistory, nameOf: (id: string) => string): () => void {
  const group = document.createElement("div");
  group.className = "camera-toolbar stamp-nav";
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Stamps you opened");
  group.innerHTML = `
    <button type="button" data-way="-1">${icon("chevronLeft")}<span>Back</span></button>
    <button type="button" data-way="1">${icon("chevronRight")}<span>Forward</span></button>`;
  host.prepend(group);
  const buttons = [...group.querySelectorAll<HTMLButtonElement>("button")];
  for (const button of buttons) button.addEventListener("click", () => trail.go(Number(button.dataset.way) as -1 | 1));
  const paint = () => {
    for (const button of buttons) {
      const back = button.dataset.way === "-1";
      const stop = trail.next(back ? -1 : 1);
      button.disabled = !stop;
      button.title = `${back ? "Back" : "Forward"}${stop ? ` to ${nameOf(stop.id)}` : ""} (${back ? "[ or Alt+←" : "] or Alt+→"})`;
      button.setAttribute("aria-label", button.title);
    }
  };
  paint();
  return paint;
}
