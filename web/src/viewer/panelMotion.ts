/**
 * Height animations for HUD panels: folding, unfolding, appearing and going away.
 *
 * Panels sit in flex columns, so each animation drives height and flex-basis together and pins grow and
 * shrink; the panels around it follow the changing size every frame instead of jumping at the end.
 * The same soft-landing curve as the character editor's panels.
 */

export const EASE = "cubic-bezier(0.16, 1, 0.3, 1)";
export const PANEL_MS = 300;

export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const PAGE_IN_MS = 260;
const PAGE_OUT_MS = 200;
const fades = new WeakMap<HTMLElement, Animation>();

/** Fade a whole page over the 3D view in or out. `done` runs once it is there or gone, unless it turned around on the way. */
export function fadePage(page: HTMLElement, on: boolean, done: () => void = () => {}): void {
  const from = fades.has(page) ? getComputedStyle(page).opacity : on ? "0" : "1";
  fades.get(page)?.cancel();
  page.style.pointerEvents = on ? "" : "none";
  if (reducedMotion()) return done();
  const fade = page.animate([{ opacity: from }, { opacity: on ? 1 : 0 }], { duration: on ? PAGE_IN_MS : PAGE_OUT_MS, easing: "ease-out", fill: "forwards" });
  fades.set(page, fade);
  fade.finished.then(() => {
    done();
    fades.delete(page);
    fade.cancel();
  }, () => {});
}

type Size = { height: number; opacity?: number; squash?: boolean; gap?: number };

function keyframe(size: Size): Keyframe {
  const px = `${size.height}px`;
  const frame: Keyframe = { height: px, flexBasis: px, flexGrow: 0, flexShrink: 0, minHeight: "0px", maxHeight: "none" };
  if (size.opacity !== undefined) frame.opacity = size.opacity;
  if (size.squash) Object.assign(frame, { paddingTop: "0px", paddingBottom: "0px", borderTopWidth: "0px", borderBottomWidth: "0px", marginTop: `${-(size.gap ?? 0)}px` });
  return frame;
}

/** The space a panel's column keeps before it, which comes and goes with the panel. */
const gapBefore = (panel: HTMLElement): number => parseFloat(getComputedStyle(panel.parentElement!).rowGap) || 0;

/** Run one height animation, clipping the panel meanwhile; resolves when it ends or is replaced. */
function animateHeight(panel: HTMLElement, from: Size, to: Size): Promise<boolean> {
  panel.style.overflow = "hidden";
  const animation = panel.animate([keyframe(from), keyframe(to)], { duration: PANEL_MS, easing: EASE });
  return animation.finished.then(
    () => {
      panel.style.overflow = "";
      return true;
    },
    () => false,
  );
}

/** Stop a panel's running animation where it is, so the next one starts from what is on screen. */
function interrupt(panel: HTMLElement): number {
  const height = panel.getBoundingClientRect().height;
  for (const animation of panel.getAnimations()) animation.cancel();
  panel.style.overflow = "";
  return height;
}

/**
 * Fold or unfold a panel. `commit` applies the end state (classes, labels). While folding, the content
 * stays drawn as the panel shrinks over it; the `folding` class turns the chevron right away.
 */
export function animateFold(panel: HTMLElement, collapsing: boolean, commit: () => void): void {
  if (reducedMotion() || panel.hidden) {
    panel.classList.remove("folding");
    commit();
    return;
  }
  const from = interrupt(panel);
  panel.classList.remove("folding");
  commit();
  const to = panel.getBoundingClientRect().height;
  if (collapsing) {
    panel.classList.remove("collapsed");
    panel.classList.add("folding");
  }
  void animateHeight(panel, { height: from }, { height: to }).then((finished) => {
    if (!finished || !collapsing) return;
    panel.classList.remove("folding");
    panel.classList.add("collapsed");
  });
}

/** A fold still running: settle it to its end state first (a second click then reverses from there). */
export function settleFold(panel: HTMLElement): void {
  if (!panel.classList.contains("folding")) return;
  panel.classList.remove("folding");
  panel.classList.add("collapsed");
}

/** Show a hidden panel by growing it open and fading it in. */
export function showPanel(panel: HTMLElement): void {
  if (!panel.hidden && !panel.classList.contains("leaving")) return;
  const from = panel.hidden ? 0 : interrupt(panel);
  panel.classList.remove("leaving");
  panel.hidden = false;
  if (reducedMotion()) return;
  const to = panel.getBoundingClientRect().height;
  void animateHeight(panel, { height: from, opacity: from ? 1 : 0, squash: !from, gap: gapBefore(panel) }, { height: to, opacity: 1 });
}

/** Ease a visible panel from the height it had (measured before its content changed) to its new height. */
export function animateResize(panel: HTMLElement, from: number): void {
  if (reducedMotion() || panel.hidden || panel.classList.contains("leaving")) return;
  interrupt(panel);
  const to = panel.getBoundingClientRect().height;
  if (Math.abs(to - from) < 1) return;
  void animateHeight(panel, { height: from }, { height: to });
}

/** Shrink a panel away and fade it out, then hide it. */
export function hidePanel(panel: HTMLElement): void {
  if (panel.hidden || panel.classList.contains("leaving")) return;
  if (reducedMotion()) {
    panel.hidden = true;
    return;
  }
  const from = interrupt(panel);
  panel.classList.add("leaving");
  void animateHeight(panel, { height: from, opacity: 1 }, { height: 0, opacity: 0, squash: true, gap: gapBefore(panel) }).then((finished) => {
    if (!finished) return;
    panel.classList.remove("leaving");
    panel.hidden = true;
  });
}
