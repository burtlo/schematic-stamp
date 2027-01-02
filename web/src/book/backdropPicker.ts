import { icon } from "../icons/icons";
import { popOut } from "../viewer/popOut";
import { BACKDROPS, EVERYWHERE, type BackdropId, type Backdrops } from "./backdrops";

export type BackdropPickerOptions = {
  /** The swatch now on screen: the stamps panel's, or the full-screen book's. */
  button: () => HTMLButtonElement;
  backdrops: () => Backdrops;
  /** What the colour would be for: the tag chosen or searched for, Favorites or a collection, or everything. */
  place: () => string;
  name: (place: string) => string;
  /** Null: no colour of its own. */
  choose: (place: string, id: BackdropId | null) => void;
  show: (on: boolean) => void;
};

export type BackdropPicker = { press: () => void; refresh: () => void; close: () => void };

const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
const chip = (id: BackdropId) => `<i class="backdrop-chip" data-backdrop="${id}"></i>`;

/** The background colours, in a panel that grows out of the swatch. */
export function mountBackdropPicker({ button, backdrops, place, name, choose, show }: BackdropPickerOptions): BackdropPicker {
  const pop = document.createElement("section");
  pop.className = "pop-out backdrop-picker";
  pop.setAttribute("aria-label", "Background color");
  pop.innerHTML = `
    <button type="button" class="pop-head" aria-label="Close"><h3>Background</h3><i class="backdrop-chip"></i></button>
    <div class="backdrop-body">
      <p class="backdrop-for"></p>
      <div class="backdrop-colors" role="group" aria-label="Colors">${BACKDROPS.map(({ id, name }) => `<button type="button" data-color="${id}" title="${name}" aria-label="${name}">${chip(id)}</button>`).join("")}</div>
      <ul class="backdrop-set" aria-label="Colors you have set"></ul>
      <label class="backdrop-show"><input type="checkbox"><span>Show background colors</span></label>
    </div>`;
  document.body.append(pop);
  const $ = <T extends HTMLElement>(selector: string) => pop.querySelector<T>(selector)!;
  const head = $<HTMLButtonElement>(".pop-head");
  const shown = $<HTMLInputElement>(".backdrop-show input");

  const panel = popOut({
    button,
    pop,
    mayClose: () => true,
    place(rect) {
      const width = Math.min(270, window.innerWidth - 16);
      const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - 8 - width));
      pop.style.width = `${width}px`;
      pop.style.left = `${left}px`;
      pop.style.top = `${rect.top}px`;
      pop.style.maxHeight = `${window.innerHeight - 8 - rect.top}px`;
      head.style.height = `${rect.height - 1}px`;
      // How far in from the right the swatch lies: not at the corner where the panel had to stay on the screen.
      head.style.setProperty("--button", `${rect.width + 2 * (left + width - rect.right)}px`);
    },
  });

  function paint(): void {
    const set = backdrops();
    const here = place();
    const mine = set.colors[here];
    const now = (set.on && (mine ?? set.colors[EVERYWHERE])) || "sky";
    for (const swatch of [button(), head]) {
      const mark = swatch.querySelector<HTMLElement>(".backdrop-chip");
      if (mark) mark.dataset.backdrop = now;
    }
    const about = `Background color of ${name(here)}`;
    button().title = about;
    button().setAttribute("aria-label", about);
    $(".backdrop-for").innerHTML = `For <b>${esc(name(here))}</b>`;
    for (const color of pop.querySelectorAll<HTMLElement>("[data-color]")) color.setAttribute("aria-pressed", String(color.dataset.color === (mine ?? now)));
    $(".backdrop-set").innerHTML = Object.entries(set.colors)
      .map(([key, id]) => `<li>${chip(id)}<span>${esc(name(key))}</span><button type="button" data-clear="${esc(key)}" title="Remove this color" aria-label="Remove the color of ${esc(name(key))}">${icon("close", 14)}</button></li>`)
      .join("");
    shown.checked = set.on;
  }

  head.addEventListener("click", () => panel.close());
  pop.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const color = target.closest<HTMLElement>("[data-color]");
    const clear = target.closest<HTMLElement>("[data-clear]");
    if (color) choose(place(), color.dataset.color as BackdropId);
    else if (clear) {
      choose(clear.dataset.clear!, null);
      $(".backdrop-colors button").focus({ preventScroll: true });
    }
  });
  shown.addEventListener("change", () => show(shown.checked));

  return {
    press() {
      if (panel.isOpen()) return panel.close();
      paint();
      panel.open();
      pop.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
    },
    refresh: paint,
    close: () => panel.close(false),
  };
}
