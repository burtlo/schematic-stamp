/**
 * Between the viewer and the gallery: the Stamps panel is pulled out until it fills the window, and its edge pushes the
 * panel on the right over, to the summary of the build on its back. Going back, it pulls the panel over again.
 */
import { EASE, fadePage, reducedMotion } from "./panelMotion";

/** How long the panel slides, and the turn of the other: when its edge gets there, until it is halfway, until it is over. */
const OPENING = { slide: 420, hit: 90, half: 240, over: 480 };
const CLOSING = { slide: 480, hit: 0, half: 210, over: 480 };
const ROUND = "10px";

/** The viewer's panels; `right` is what the summary is on the back of, when it is there. */
export type Sides = { left: HTMLElement; right: HTMLElement | null };

const shown = (el: HTMLElement | null) => Boolean(el && el.getBoundingClientRect().width);
const turned = (degrees: number, aside = 0) => `perspective(1400px) translateX(${aside}px) rotateY(${degrees}deg)`;

let running: Animation[] = [];

/** Move between the two with the gallery (`page`) already in the document. `done` runs at the end, unless it turned around on the way. */
export function pullDrawer(page: HTMLElement, sides: Sides, out: boolean, done: () => void = () => {}): void {
  for (const animation of running) animation.cancel();
  running = [];
  const drawer = page.querySelector<HTMLElement>(".book-drawer")!;
  const summary = page.querySelector<HTMLElement>(".book-facing")!;
  // On a phone both fill the screen already, and in a narrow window the two do not lie side by side.
  const beside = summary.getBoundingClientRect().left > drawer.getBoundingClientRect().left;
  if (reducedMotion() || document.documentElement.hasAttribute("data-phone") || !beside || !shown(sides.left)) return fadePage(page, out, done);

  const mine: Animation[] = (running = []);
  const play = (el: HTMLElement | null, frames: Keyframe[], options: KeyframeAnimationOptions) => {
    if (el) mine.push(el.animate(out ? frames : [...frames].reverse(), { fill: "both", easing: EASE, duration: (out ? OPENING : CLOSING).slide, ...options }));
  };
  page.style.pointerEvents = out ? "" : "none";
  const time = out ? OPENING : CLOSING;

  const from = sides.left.getBoundingClientRect();
  const to = drawer.getBoundingClientRect();
  const gone = { right: to.right - from.right, bottom: to.bottom - from.bottom };
  play(drawer, [{ clipPath: `inset(0 ${gone.right}px ${gone.bottom}px 0 round ${ROUND})` }, { clipPath: `inset(0 0 0 0 round ${ROUND})` }], {});
  play(page.querySelector(".book-frame"), [{ right: `${gone.right - 1}px`, bottom: `${gone.bottom - 1}px` }, { right: "-1px", bottom: "-1px" }], {});
  play(page.querySelector(".book-divider"), [{ transform: `translateX(${-gone.right}px)` }, { transform: "none" }], {});
  // One panel gives way to the other where they are the same, then what is new comes up.
  play(drawer, [{ opacity: 0 }, { opacity: 1 }], { duration: 140, delay: out ? 0 : time.slide - 140, easing: "linear" });
  for (const part of page.querySelectorAll<HTMLElement>(".book-tools, .book-filters, .book-pages, .book-aside")) {
    play(part, [{ opacity: 0 }, { opacity: 1 }], { duration: 240, delay: out ? 100 : 0, easing: "ease-out" });
  }
  // The panel on the right is under it, and has to be seen until it stands on its edge.
  play(page.querySelector(".book-scrim"), [{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: out ? time.half - 20 : 0, easing: "linear" });

  const front = shown(sides.right) ? sides.right : null;
  const back = summary.getBoundingClientRect();
  const face = front?.getBoundingClientRect();
  const aside = face ? back.left + back.width / 2 - face.left - face.width / 2 : 0;
  const first = { duration: time.half - time.hit, delay: time.hit, easing: "ease-in" };
  const second = { duration: time.over - time.half, delay: time.half, easing: "ease-out" };
  if (front) {
    play(front, [{ transform: turned(0) }, { transform: turned(-90, aside) }], out ? first : second);
    play(summary, [{ transform: turned(90) }, { transform: turned(0) }], out ? second : first);
  } else play(summary, [{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: "ease-out" });

  void Promise.all(mine.map((animation) => animation.finished)).then(
    () => {
      if (running === mine) running = [];
      done();
      for (const animation of mine) animation.cancel();
    },
    // Turned around on the way: a gallery that was leaving is still gone for good.
    () => {
      if (!out) done();
    },
  );
}

/** The handle on the Stamps panel's edge: a click or a pull to the right calls `open`. */
export function bindPull(handle: HTMLElement, open: () => void): void {
  const FAR = 36;
  let start: number | null = null;
  const follow = (by: number) => {
    handle.style.transform = by ? `translateX(${by}px)` : "";
  };
  const end = () => {
    start = null;
    follow(0);
  };
  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    handle.setPointerCapture(event.pointerId);
    start = event.clientX;
  });
  handle.addEventListener("pointermove", (event) => {
    if (start === null) return;
    const by = Math.max(0, event.clientX - start);
    if (by < FAR) return follow(by);
    end();
    open();
  });
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
  handle.addEventListener("click", () => open());
}
