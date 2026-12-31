/**
 * On a screen too narrow for a panel on each side, the build gets the top and one panel at a time the bottom, picked with
 * the tabs along the edge. styles.css lays it out from what is set on the page here: data-phone, data-pane and data-tall.
 */
import { icon, type IconName } from "../icons/icons";

/** Too narrow for both columns, or a phone on its side. */
export const PHONE = "(max-width: 900px), (max-height: 480px) and (max-width: 1000px)";

const DOUBLE_TAP_MS = 450;

export type Pane = "view" | "stamps" | "build";

const TABS: { pane: Pane; icon: IconName; label: string }[] = [
  { pane: "view", icon: "cube", label: "View" },
  { pane: "stamps", icon: "grid", label: "Stamps" },
  { pane: "build", icon: "list", label: "Build" },
];

/** The panel to show once a stamp was opened or closed: the start page takes over, and a stamp tapped in the list stays in reach of it. */
export function paneAfter(pane: Pane, closed: boolean): Pane {
  if (closed) return "view";
  return pane === "stamps" ? "stamps" : "view";
}

export function mountPhoneLayout(hudRoot: HTMLElement): void {
  const page = document.documentElement;
  const narrow = window.matchMedia(PHONE);
  let pane: Pane = "view";
  let tall = false;
  let tapped = -Infinity;
  const starting = () => page.hasAttribute("data-start");

  const bar = document.createElement("nav");
  bar.id = "phone-tabs";
  bar.setAttribute("aria-label", "Show");
  bar.innerHTML = `${TABS.map((tab) => `<button type="button" data-pane-tab="${tab.pane}">${icon(tab.icon, 20)}<span>${tab.label}</span></button>`).join("")}
    <button type="button" class="phone-tall" data-tall-toggle>${icon("up", 20)}<span></span></button>`;
  hudRoot.after(bar);
  const tallButton = bar.querySelector<HTMLButtonElement>("[data-tall-toggle]")!;

  function paint(): void {
    page.toggleAttribute("data-phone", narrow.matches);
    page.dataset.pane = pane;
    page.toggleAttribute("data-tall", tall);
    for (const button of bar.querySelectorAll<HTMLButtonElement>("[data-pane-tab]")) {
      const mine = button.dataset.paneTab === pane;
      button.classList.toggle("active", mine);
      button.setAttribute("aria-pressed", String(mine));
      if (button.dataset.paneTab === "view") button.querySelector("span")!.textContent = starting() ? "Start" : "View";
      if (button.dataset.paneTab === "build") button.disabled = starting();
    }
    // With no build above it there is nothing to share the screen with.
    tallButton.disabled = pane === "view" || starting();
    tallButton.classList.toggle("down", tall);
    tallButton.querySelector("span")!.textContent = tall ? "Less" : "More";
    tallButton.title = tall ? "Show the build above the panel" : "Give the panel the whole screen";
    // A panel folded on a wide screen would leave its half empty.
    if (narrow.matches && pane !== "view") {
      const folded = pane === "stamps" ? ".hud-library.collapsed" : ".hud-materials.collapsed";
      hudRoot.querySelector<HTMLButtonElement>(`${folded} .panel-fold`)?.click();
    }
  }

  bar.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!button) return;
    // The second tap of a double tap would undo the first.
    const again = event.timeStamp - tapped < DOUBLE_TAP_MS;
    tapped = event.timeStamp;
    if (again && button !== tallButton && button.dataset.paneTab === pane) return;
    if (button === tallButton) tall = !tall;
    // Its tab puts an open panel away again, for the whole build.
    else pane = button.dataset.paneTab === pane ? "view" : (button.dataset.paneTab as Pane);
    paint();
  });

  let started = starting();
  new MutationObserver(() => {
    if (starting() === started) return;
    started = starting();
    pane = paneAfter(pane, started);
    if (!started) tall = false;
    paint();
  }).observe(page, { attributes: true, attributeFilter: ["data-start"] });
  narrow.addEventListener("change", paint);
  paint();
}
