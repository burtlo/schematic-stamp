/**
 * Drawing a piece of a panel again so that the eye can follow: what is new slides in, what is gone fades where it was, what
 * moved glides to its place, and a button that turned on or off blends into its new colors.
 *
 * Parts are told apart by their `data-key`; one inside another with a key moves along with it.
 */
import { EASE, reducedMotion } from "./panelMotion";

const IN_MS = 240;
const OUT_MS = 160;
const RESTYLE_MS = 180;
const STYLES = ["backgroundColor", "borderColor", "color", "opacity"] as const;

type Look = { element: HTMLElement; box: DOMRect; style: Record<(typeof STYLES)[number], string>; within: string | undefined };

const parentKey = (element: HTMLElement) => element.parentElement?.closest<HTMLElement>("[data-key]")?.dataset.key;

function looks(root: HTMLElement): Map<string, Look> {
  const found = new Map<string, Look>();
  root.querySelectorAll<HTMLElement>("[data-key]").forEach((element) => {
    // Out of the way already: a part still fading from the last time.
    if (element.closest(".going")) return;
    const style = getComputedStyle(element);
    found.set(element.dataset.key!, {
      element,
      box: element.getBoundingClientRect(),
      style: Object.fromEntries(STYLES.map((name) => [name, style[name]])) as Look["style"],
      within: parentKey(element),
    });
  });
  return found;
}

/** Leave a copy of a part that is gone where it was, to fade there. Nobody can press, reach or hear it. */
function fadeOut({ element, box }: Look, into: HTMLElement): void {
  const at = into.getBoundingClientRect();
  element.classList.add("going");
  element.inert = true;
  element.setAttribute("aria-hidden", "true");
  for (const each of [element, ...element.querySelectorAll<HTMLElement>("*")]) {
    for (const name of Object.keys(each.dataset)) delete each.dataset[name];
    each.removeAttribute("id");
  }
  Object.assign(element.style, {
    position: "absolute",
    left: `${box.left - at.left - into.clientLeft + into.scrollLeft}px`,
    top: `${box.top - at.top - into.clientTop + into.scrollTop}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
    boxSizing: "border-box",
    margin: "0",
    pointerEvents: "none",
  });
  into.append(element);
  const gone = () => element.remove();
  element.animate([{ opacity: getComputedStyle(element).opacity }, { opacity: 0, scale: 0.97 }], { duration: OUT_MS, easing: "ease-out", fill: "forwards" }).finished.then(gone, gone);
}

/**
 * Run `draw`, which replaces what is in `root`, and animate from what was there. Parts that go fade inside the same
 * container as before, found by its `data-motion` name, so they keep their looks.
 */
export function redraw(root: HTMLElement, draw: () => void): void {
  if (reducedMotion() || !root.getClientRects().length) return draw();
  const before = looks(root);
  const containers = new Map([...before].map(([key, { element }]) => [key, element.closest<HTMLElement>("[data-motion]")?.dataset.motion]));
  draw();
  const now = looks(root);
  for (const [key, { element, box, style, within }] of now) {
    const was = before.get(key);
    if (!was) {
      // A part inside a new one comes with it.
      if (!within || before.has(within)) element.animate([{ opacity: 0, translate: "0 6px" }, { opacity: 0, offset: 0.12 }, { opacity: style.opacity, translate: "0 0" }], { duration: IN_MS, easing: EASE });
      continue;
    }
    const outer = within ? { was: before.get(within)?.box, now: now.get(within)?.box } : {};
    const moved = (side: "left" | "top") => was.box[side] - (outer.was?.[side] ?? 0) - (box[side] - (outer.now?.[side] ?? 0));
    // One that got wider or narrower only moves up or down: sliding sideways it would cross the others.
    const resized = Math.abs(was.box.width - box.width) > 1;
    const [dx, dy] = outer.was || !within ? [resized ? 0 : moved("left"), moved("top")] : [0, 0];
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) element.animate([{ translate: `${dx}px ${dy}px` }, { translate: "0 0" }], { duration: IN_MS, easing: EASE });
    if (STYLES.some((name) => was.style[name] !== style[name])) {
      element.animate([was.style, style], { duration: RESTYLE_MS, easing: "ease-out" });
    }
  }
  for (const [key, look] of before) {
    if (now.has(key) || (look.within && !now.has(look.within))) continue;
    const name = containers.get(key);
    const into = name ? root.querySelector<HTMLElement>(`[data-motion="${name}"]`) ?? (root.dataset.motion === name ? root : null) : null;
    if (into) fadeOut(look, into);
  }
}

/** Fade a part of a panel in as it takes the place of another. */
export function fadeIn(element: HTMLElement): void {
  if (!reducedMotion()) element.animate([{ opacity: 0, translate: "0 4px" }, { opacity: 1, translate: "0 0" }], { duration: IN_MS, easing: EASE });
}
