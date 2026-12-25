/** Farthest the pointer may wander, in px, for a press to count as a click and not a drag of the camera. */
const STILL_PX = 5;

export type StillClick = (event: PointerEvent, button: "main" | "second") => void;

/** Clicks on the view, left out when the pointer moved or a second finger joined in: those turn, move or zoom it. */
export function onStillClick(target: HTMLElement, run: StillClick): void {
  let press: { id: number; x: number; y: number; button: "main" | "second" } | null = null;
  target.addEventListener("pointerdown", (event) => {
    if (press || !event.isPrimary || event.button === 1) {
      press = null;
      return;
    }
    // Control-click is a right-click on a Mac.
    const button = event.button === 2 || event.ctrlKey ? "second" : "main";
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, button };
  });
  target.addEventListener("pointermove", (event) => {
    if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > STILL_PX) press = null;
  });
  target.addEventListener("pointercancel", () => (press = null));
  // Released anywhere: a press that ends over a panel must not linger.
  window.addEventListener("pointerup", (event) => {
    const done = press;
    press = null;
    if (done?.id === event.pointerId && event.target === target) run(event, done.button);
  });
}
