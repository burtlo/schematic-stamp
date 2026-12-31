/**
 * On a screen too narrow for a panel on each side the tabs along the edge lead to four places: the start page, the
 * stamps (the full-screen gallery, with the list of categories behind it), the build in 3D, and the build's own panel.
 * styles.css lays them out from what is set on the page here: data-phone, data-pane and data-tall.
 */
import { icon, type IconName } from "../icons/icons";

/** Too narrow for both columns, or a phone on its side. */
export const PHONE = "(max-width: 900px), (max-height: 480px) and (max-width: 1000px)";
/** Sent on the document when a build is opened, or the start page: both show where the 3D view is. */
export const SHOW_VIEW = "stamp-book:show-view";

export type Pane = "view" | "stamps" | "build";

/** The full-screen book, and what closes the open build for the start page. */
export type Gallery = { home: () => void; open: () => void; leave: () => void; isOpen: () => boolean };

/** The start page stands where the 3D view does while no build is open. */
const TABS: { pane: Pane | "home"; icon: IconName; label: string }[] = [
  { pane: "home", icon: "house", label: "Home" },
  { pane: "stamps", icon: "grid", label: "Stamps" },
  { pane: "view", icon: "cube", label: "3D view" },
  { pane: "build", icon: "list", label: "Build" },
];
/** How far the handle is dragged before it counts, in pixels. */
const DRAG = 24;

/** What the handle does after being dragged `by` pixels down (up is negative), or tapped: how the panel stands next. */
export function afterHandle(tall: boolean, by: number): "tall" | "half" | "away" {
  if (Math.abs(by) < DRAG) return tall ? "half" : "tall";
  if (by < 0) return "tall";
  return tall ? "half" : "away";
}

export function mountPhoneLayout(hudRoot: HTMLElement, gallery: Gallery): void {
  const page = document.documentElement;
  const narrow = window.matchMedia(PHONE);
  let pane: Pane = "view";
  let tall = false;
  const starting = () => page.hasAttribute("data-start");

  const bar = document.createElement("nav");
  bar.id = "phone-tabs";
  bar.setAttribute("aria-label", "Show");
  bar.innerHTML = TABS.map((tab) => `<button type="button" data-pane-tab="${tab.pane}">${icon(tab.icon, 20)}<span>${tab.label}</span></button>`).join("");
  const handle = document.createElement("button");
  handle.type = "button";
  handle.id = "phone-handle";
  hudRoot.after(handle, bar);

  function paint(): void {
    page.toggleAttribute("data-phone", narrow.matches);
    page.dataset.pane = pane;
    page.toggleAttribute("data-tall", tall && pane === "build");
    for (const button of bar.querySelectorAll<HTMLButtonElement>("[data-pane-tab]")) {
      const mine = button.dataset.paneTab === (starting() && pane === "view" ? "home" : pane);
      button.classList.toggle("active", mine);
      button.setAttribute("aria-pressed", String(mine));
      // Nothing to show without a build.
      button.disabled = starting() && (button.dataset.paneTab === "view" || button.dataset.paneTab === "build");
    }
    handle.setAttribute("aria-label", tall ? "Show the build above the panel" : "Give the panel the whole screen");
    handle.setAttribute("aria-expanded", String(tall));
    // A panel folded on a wide screen would leave its half empty.
    if (narrow.matches && pane !== "view") {
      const folded = pane === "stamps" ? ".hud-library.collapsed" : ".hud-materials.collapsed";
      hudRoot.querySelector<HTMLButtonElement>(`${folded} .panel-fold`)?.click();
    }
  }

  function go(next: Pane): void {
    pane = next;
    tall = false;
    if (next !== "stamps") gallery.leave();
    paint();
    if (next === "stamps") gallery.open();
  }

  bar.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-pane-tab]");
    const next = button?.dataset.paneTab as Pane | "home" | undefined;
    if (next === "home") return gallery.home();
    // The categories lie under the same tab as the gallery: it leads back there.
    if (next && (next !== pane || (next === "stamps" && !gallery.isOpen()))) go(next);
  });

  let from: number | null = null;
  let by = 0;
  handle.addEventListener("pointerdown", (event) => {
    from = event.clientY;
    by = 0;
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener("pointermove", (event) => {
    if (from !== null) by = event.clientY - from;
  });
  handle.addEventListener("click", () => {
    const next = afterHandle(tall, by);
    from = null;
    by = 0;
    if (next === "away") return go("view");
    tall = next === "tall";
    paint();
  });

  const showView = () => {
    if (pane === "stamps") go("view");
  };
  document.addEventListener(SHOW_VIEW, showView);
  let started = starting();
  new MutationObserver(() => {
    if (starting() === started) return;
    started = starting();
    // Closing a build leads to the start page; opening one from there shows it.
    if (started || pane === "stamps") go("view");
    else paint();
  }).observe(page, { attributes: true, attributeFilter: ["data-start"] });
  narrow.addEventListener("change", () => {
    if (gallery.isOpen()) pane = "stamps";
    paint();
  });
  paint();
  // A phone starts with the stamps, unless the address is that of a build.
  if (narrow.matches && starting()) go("stamps");
}
