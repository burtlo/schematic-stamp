import { icon } from "../icons/icons";
import { popOut } from "./popOut";
import { MOST, PRETTY_AMOUNTS, PRETTY_DEFAULTS, PRETTY_SWITCHES, type PrettyAmount, type PrettySettings, type PrettySwitch } from "./prettySettings";

export type PrettyPanelOptions = {
  /** The arrow on the Pretty button. */
  button: HTMLButtonElement;
  /** The 3D view: the panel stays open while one turns the build to see what a slider does. */
  view: HTMLElement;
  settings: PrettySettings;
  onChange: (settings: PrettySettings) => void;
};

const words = (value: number) => (value === 0 ? "Off" : `${Math.round(value * 100)}%`);

/** The effects of the pretty view, each with a slider, in a panel that grows out of the Pretty button. */
export function mountPrettyPanel({ button, view, settings: first, onChange }: PrettyPanelOptions): { close: () => void } {
  let settings = first;
  const pop = document.createElement("section");
  pop.className = "pop-out pretty-panel";
  pop.setAttribute("aria-label", "Pretty settings");
  pop.innerHTML = `
    <button type="button" class="pop-head" aria-label="Close"><h3>Pretty</h3>${icon("chevronDown", 16)}</button>
    <div class="pretty-body">
      ${PRETTY_AMOUNTS.map(({ id, name, about }) => `<label title="${about}"><span>${name}</span><output></output><input type="range" data-amount="${id}" min="0" max="${MOST}" step="0.1"></label>`).join("")}
      ${PRETTY_SWITCHES.map(({ id, name, about }) => `<label class="pretty-switch" title="${about}"><input type="checkbox" data-switch="${id}"><span>${name}</span></label>`).join("")}
      <button type="button" class="pretty-reset">Back to how it was made</button>
    </div>`;
  document.body.append(pop);
  const head = pop.querySelector<HTMLButtonElement>(".pop-head")!;
  const reset = pop.querySelector<HTMLButtonElement>(".pretty-reset")!;

  function paint(): void {
    for (const slider of pop.querySelectorAll<HTMLInputElement>("[data-amount]")) {
      const value = settings[slider.dataset.amount as PrettyAmount];
      slider.value = String(value);
      slider.setAttribute("aria-valuetext", words(value));
      slider.parentElement!.querySelector("output")!.textContent = words(value);
    }
    for (const box of pop.querySelectorAll<HTMLInputElement>("[data-switch]")) box.checked = settings[box.dataset.switch as PrettySwitch];
    reset.disabled = Object.entries(settings).every(([id, value]) => value === PRETTY_DEFAULTS[id as keyof PrettySettings]);
  }

  function set(next: PrettySettings): void {
    settings = next;
    paint();
    onChange(settings);
  }

  const panel = popOut({
    button,
    pop,
    mayClose: () => true,
    staysFor: (target) => view.contains(target),
    place(rect) {
      const width = Math.min(270, window.innerWidth - 16);
      // As far right as the toolbar's own space goes, so that it lies beside the build and not over it.
      const end = Math.max(rect.right, button.closest("#camera-root")!.getBoundingClientRect().right);
      const left = Math.max(8, Math.min(rect.left, end - width, window.innerWidth - 8 - width));
      pop.style.width = `${width}px`;
      pop.style.left = `${left}px`;
      pop.style.top = `${rect.top}px`;
      pop.style.maxHeight = `${window.innerHeight - 8 - rect.top}px`;
      head.style.height = `${rect.height - 1}px`;
      head.style.setProperty("--button", `${rect.width + 2 * Math.max(0, left + width - rect.right)}px`);
    },
  });

  button.addEventListener("click", () => {
    paint();
    panel.open();
    pop.querySelector<HTMLElement>("input")!.focus({ preventScroll: true });
  });
  head.addEventListener("click", () => panel.close());
  reset.addEventListener("click", () => set({ ...PRETTY_DEFAULTS }));
  pop.addEventListener("input", ({ target }) => {
    const { dataset, value, checked } = target as HTMLInputElement;
    if (dataset.amount) set({ ...settings, [dataset.amount]: Number(value) });
    else if (dataset.switch) set({ ...settings, [dataset.switch]: checked });
  });
  return { close: () => panel.close(false) };
}
