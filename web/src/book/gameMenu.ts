import { icon } from "../icons/icons";
import { animateResize } from "../viewer/panelMotion";
import { popOut } from "../viewer/popOut";
import type { PhotoButton } from "./photos";
import type { Stamp } from "./stampBook";

export type GameMenuOptions = {
  /** The Minecraft button now on screen: the stamp panel's, or the one on the book's page. */
  button: () => HTMLButtonElement;
  /** Copy the stamp to the game's schematics; returns what to tell. */
  put: (stamp: Stamp) => Promise<string>;
  /** Game folders are set for that. */
  canPut: () => boolean;
  /** What takes photos and counts along, where the button is. */
  photos: () => PhotoButton | null;
};

export type GameMenu = {
  /** This computer can do something here, so there should be a button. */
  ready: () => boolean;
  press: (stamp: Stamp) => void;
  close: () => void;
};

/** What the game can do with a stamp, in a panel that grows out of its button: get a copy of it, or photograph it. */
export function mountGameMenu({ button, put, canPut, photos }: GameMenuOptions): GameMenu {
  const pop = document.createElement("section");
  pop.className = "pop-out game-menu";
  pop.setAttribute("aria-label", "Minecraft");
  pop.innerHTML = `
    <button type="button" class="pop-head" aria-label="Close"><h3>Minecraft</h3>${icon("cube", 18)}</button>
    <button type="button" class="game-do" data-put>${icon("download", 18)}<span>Put in the game<small>Copies it to your schematics folder</small></span></button>
    <button type="button" class="game-do" data-photo>${icon("camera", 18)}<span></span></button>
    <p class="game-said" role="status" hidden></p>`;
  document.body.append(pop);
  const head = pop.querySelector<HTMLButtonElement>(".pop-head")!;
  const putButton = pop.querySelector<HTMLButtonElement>("[data-put]")!;
  const photoButton = pop.querySelector<HTMLButtonElement>("[data-photo]")!;
  const said = pop.querySelector<HTMLElement>(".game-said")!;
  let stamp: Stamp | null = null;

  const panel = popOut({
    button,
    pop,
    mayClose: () => true,
    place(rect) {
      const width = Math.min(290, window.innerWidth - 16);
      pop.style.width = `${width}px`;
      pop.style.left = `${Math.max(8, rect.right - width)}px`;
      head.style.height = `${rect.height - 1}px`;
      head.style.setProperty("--button", `${rect.width}px`);
      // From a button in the lower half it grows up, and its first row, still over the button, is the last.
      const up = rect.top > window.innerHeight / 2;
      pop.classList.toggle("up", up);
      pop.style.top = up ? "auto" : `${rect.top}px`;
      pop.style.bottom = up ? `${window.innerHeight - rect.bottom}px` : "auto";
    },
  });

  function tell(text: string): void {
    const from = pop.offsetHeight;
    said.textContent = text;
    said.hidden = !text;
    animateResize(pop, from);
  }

  function paintPhotos(): void {
    const taker = photos();
    photoButton.hidden = !taker?.ready();
    photoButton.disabled = !taker?.free();
    photoButton.querySelector("span")!.innerHTML = `${stamp?.photos ? "Take its photos again" : "Take photos"}<small>${taker?.free() ? "In the real game, with your shaders" : "Photos are being taken now"}</small>`;
  }

  head.addEventListener("click", () => panel.close());
  putButton.addEventListener("click", async () => {
    const one = stamp;
    if (!one) return;
    putButton.disabled = true;
    tell("Copying…");
    const text = await put(one).catch((error: unknown) => (error instanceof Error ? error.message : String(error)));
    putButton.disabled = false;
    if (stamp?.id === one.id && panel.isOpen()) tell(text);
  });
  photoButton.addEventListener("click", () => {
    if (stamp) photos()?.take([stamp]);
    panel.close();
  });

  return {
    ready: () => canPut() || Boolean(photos()?.ready()),
    press(next) {
      if (panel.isOpen()) return panel.close();
      stamp = next;
      said.hidden = true;
      putButton.hidden = !canPut();
      paintPhotos();
      panel.open();
      pop.querySelector<HTMLElement>(".game-do:not([hidden], :disabled)")?.focus({ preventScroll: true });
    },
    close: () => panel.close(false),
  };
}
