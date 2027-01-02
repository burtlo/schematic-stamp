import { reducedMotion } from "./panelMotion";

const CLOSE_MS = 180;

export type PopOut = {
  open: () => void;
  /** Shrinks back into the button; the keyboard goes back to it unless `refocus` is false. */
  close: (refocus?: boolean) => void;
  isOpen: () => boolean;
};

export type PopOutOptions = {
  /** The button, or a way to get the one on screen now. */
  button: HTMLButtonElement | (() => HTMLButtonElement);
  /** The panel, position: fixed with the class "pop-out". Its first row lies over the button, see `place`. */
  pop: HTMLElement;
  /** Put the panel where its first row covers the button, whose box is given; also run when the window changes size. */
  place: (button: DOMRect) => void;
  /** False while the panel has to stay, like halfway through saving. */
  mayClose: () => boolean;
  /** What may be pressed outside the panel without closing it. */
  staysFor?: (target: Node) => boolean;
  /** Runs as it starts to close. */
  closed?: () => void;
  /** How round its corners are once open; a panel that keeps the name of its button on show has the button's. */
  round?: string;
};

/**
 * A panel that grows out of its button and shrinks back into it. It is clipped to the button's box, so what the button
 * shows can stay put while the panel opens around it. A press outside or Escape closes it.
 */
export function popOut({ button: given, pop, place, mayClose, staysFor, closed, round = "12px" }: PopOutOptions): PopOut {
  let closing: ReturnType<typeof setTimeout> | undefined;
  let shown = false;
  const current = () => (typeof given === "function" ? given() : given);
  current().setAttribute("aria-haspopup", "dialog");
  current().setAttribute("aria-expanded", "false");
  pop.setAttribute("role", "dialog");
  pop.hidden = true;

  /** Its corners turn into the button's on the way, or both would show while it lies over the button. */
  const corner = () => getComputedStyle(current()).borderTopRightRadius;
  const buttonClip = () => {
    const rect = current().getBoundingClientRect();
    const box = pop.getBoundingClientRect();
    return `inset(${rect.top - box.top}px ${box.right - rect.right}px ${box.bottom - rect.bottom}px ${rect.left - box.left}px round ${corner()})`;
  };

  function open(): void {
    if (shown) return;
    const button = current();
    clearTimeout(closing);
    shown = true;
    const fresh = pop.hidden;
    pop.hidden = false;
    place(button.getBoundingClientRect());
    // Opened again while it was still closing, it goes on from where it is.
    if (fresh) {
      pop.style.clipPath = buttonClip();
      pop.style.borderRadius = corner();
      void pop.offsetWidth;
    }
    pop.inert = false;
    pop.classList.add("open");
    pop.style.clipPath = `inset(0 round ${round})`;
    pop.style.borderRadius = round;
    button.setAttribute("aria-expanded", "true");
    button.classList.add("under-pop");
  }

  function close(refocus = true): void {
    if (!shown || !mayClose()) return;
    shown = false;
    const button = current();
    const focused = pop.contains(document.activeElement);
    pop.classList.remove("open");
    pop.inert = true;
    pop.style.clipPath = buttonClip();
    pop.style.borderRadius = corner();
    button.setAttribute("aria-expanded", "false");
    // Seen again at once, so it can take the keyboard; the panel lies over it until it is gone.
    button.classList.remove("under-pop");
    closing = setTimeout(() => (pop.hidden = true), reducedMotion() ? 0 : CLOSE_MS);
    if (refocus && focused) button.focus({ preventScroll: true });
    closed?.();
  }

  document.addEventListener("pointerdown", (event) => {
    if (shown && !pop.contains(event.target as Node) && !current().contains(event.target as Node) && !staysFor?.(event.target as Node)) close(false);
  });
  // Before anyone else hears it: Escape then only closes the panel.
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !shown) return;
    event.stopPropagation();
    close();
  }, true);
  window.addEventListener("resize", () => shown && place(current().getBoundingClientRect()));

  return { open, close, isOpen: () => shown };
}
