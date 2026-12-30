import { icon } from "../icons/icons";
import { redraw } from "../viewer/contentMotion";
import { animateResize } from "../viewer/panelMotion";
import { popOut } from "../viewer/popOut";

/** Favorites or one of the collections, as a row of the list. */
export type KeepPlace = { tab: string; name: string; count: number; picture: string | null; holds: boolean };

export type KeepInOptions = {
  /** The button for this stamp now on screen: the stamp panel's, or the book's, which is drawn anew each time. */
  button: () => HTMLButtonElement;
  /** The stamp open in the 3D view: when it changes, the list is about another one and closes. */
  openStamp: () => string;
  /** Favorites first, then every collection. */
  places: (stampId: string) => KeepPlace[];
  setKept: (tab: string, stampId: string, on: boolean) => void;
  /** Make a collection with the stamp in it; returns what is wrong with the name, or null. */
  make: (name: string, stampId: string) => string | null;
};

export type KeepIn = {
  /** The button was pressed: shows the list, and first puts a stamp that is nowhere yet in Favorites. */
  press: (stampId: string) => void;
  /** Something may have changed elsewhere, like F pressed or another stamp opened. */
  refresh: () => void;
  close: () => void;
};

/** With more collections than this there is a box to find one in. */
const FIND_FROM = 8;

const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

/** Names of where a stamp is kept, for example "In Favorites and Clocks". */
export function keptText(names: string[]): string {
  if (!names.length) return "";
  return `In ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`}`;
}

/** As large as the round checks in the list, and once kept as solid (styles.css). */
const keepMark = (kept: boolean) => icon(kept ? "checkCircle" : "plusCircle", 24);

/** Plus while a stamp is kept nowhere, a check once it is. */
export function paintKeepButton(button: HTMLElement, names: string[]): void {
  const kept = names.length > 0;
  if (button.dataset.kept !== String(kept)) {
    button.dataset.kept = String(kept);
    button.innerHTML = keepMark(kept);
  }
  button.classList.toggle("active", kept);
  button.title = kept ? `${keptText(names)}. Change it (C)` : "Add to Favorites or a collection (C)";
  button.setAttribute("aria-label", kept ? `${keptText(names)}. Change it` : "Add to Favorites or a collection");
}

/** One button for Favorites and collections: a list to tick, which grows out of the button. */
export function mountKeepIn({ button, openStamp, places, setKept, make }: KeepInOptions): KeepIn {
  const pop = document.createElement("section");
  pop.className = "pop-out keep-in";
  pop.id = "hud-keep-in";
  pop.setAttribute("aria-label", "Favorites and collections");
  pop.innerHTML = `
    <button type="button" class="pop-head" aria-label="Close"><h3>Add to</h3><span class="keep-mark"></span></button>
    <input type="search" class="keep-find" placeholder="Find a collection" aria-label="Find a collection" autocomplete="off" hidden>
    <ul class="keep-list" data-motion="keep"></ul>
    <p class="keep-none" hidden>No collection has that in its name.</p>
    <button type="button" class="keep-new">${icon("plus", 18)}<span>New collection</span></button>
    <form class="keep-form" hidden>
      <input type="text" maxlength="40" placeholder="Name, like Castle build" aria-label="New collection name" autocomplete="off">
      <button type="submit">Create</button>
      <p class="keep-error" role="status"></p>
    </form>`;
  document.body.append(pop);
  const $ = <T extends HTMLElement>(selector: string) => pop.querySelector<T>(selector)!;
  const head = $<HTMLButtonElement>(".pop-head");
  const heading = $(".pop-head h3");
  const mark = $(".keep-mark");
  const list = $(".keep-list");
  const find = $<HTMLInputElement>(".keep-find");
  const makeNew = $<HTMLButtonElement>(".keep-new");
  const form = $<HTMLFormElement>(".keep-form");
  const nameBox = $<HTMLInputElement>(".keep-form input");
  const problem = $(".keep-error");
  let stampId = "";
  let openThen = "";
  /** The rows keep the order they had when the list opened, so none jumps away from the pointer when ticked. */
  let order: string[] = [];

  /** The button is the upper right corner; near the foot of the window the list moves up as far as it needs. */
  function place(rect: DOMRect): void {
    const width = Math.min(300, window.innerWidth - 16);
    pop.style.width = `${width}px`;
    pop.style.left = `${Math.max(8, rect.right - width)}px`;
    head.style.height = `${rect.height - 1}px`;
    head.style.setProperty("--button", `${rect.width}px`);
    // Its height counts the first row, so that comes before this. Growing later, it scrolls instead of leaving the window.
    pop.style.maxHeight = "";
    const top = Math.max(8, Math.min(rect.top, window.innerHeight - 8 - pop.offsetHeight));
    pop.style.top = `${top}px`;
    pop.style.maxHeight = `min(80vh, 30rem, ${window.innerHeight - 8 - top}px)`;
  }
  const panel = popOut({ button, pop, place, mayClose: () => true });

  function rows(): KeepPlace[] {
    const now = places(stampId);
    const at = (tab: string) => (order.includes(tab) ? order.indexOf(tab) : order.length);
    return now.sort((a, b) => at(a.tab) - at(b.tab));
  }

  const rowHtml = ({ tab, name, count, picture, holds }: KeepPlace) => `
    <li data-key="${esc(tab)}"><label>
      ${picture ? `<img src="${esc(picture)}" alt="">` : `<span class="keep-blank">${icon(tab === "favorites" ? "star" : "folderPlus", 16)}</span>`}
      <span class="keep-name">${esc(name)}<small>${count} ${count === 1 ? "stamp" : "stamps"}</small></span>
      <input type="checkbox" data-keep="${esc(tab)}"${holds ? " checked" : ""}><span class="keep-check" aria-hidden="true">${icon("check", 14)}</span>
    </label></li>`;

  function draw(): void {
    const all = rows();
    const wanted = find.value.trim().toLowerCase();
    const shown = all.filter(({ tab, name }) => (tab === "favorites" ? !wanted : name.toLowerCase().includes(wanted)));
    const focused = pop.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.keep : undefined;
    redraw(list, () => (list.innerHTML = shown.map(rowHtml).join("")));
    if (focused) list.querySelector<HTMLElement>(`[data-keep="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
    find.hidden = all.length <= FIND_FROM;
    $(".keep-none").hidden = shown.length > 0;
    paintMark(all);
  }

  function paintMark(all: KeepPlace[]): void {
    const kept = all.some(({ holds }) => holds);
    if (mark.dataset.kept === String(kept)) return;
    mark.dataset.kept = String(kept);
    mark.innerHTML = keepMark(kept);
  }

  /** Checks and counts, leaving the rows themselves alone. */
  function update(): void {
    const all = rows();
    for (const { tab, count, holds } of all) {
      const box = list.querySelector<HTMLInputElement>(`[data-keep="${CSS.escape(tab)}"]`);
      if (!box) continue;
      box.checked = holds;
      box.closest("label")!.querySelector("small")!.textContent = `${count} ${count === 1 ? "stamp" : "stamps"}`;
    }
    paintMark(all);
  }

  function naming(on: boolean): void {
    const from = pop.offsetHeight;
    form.hidden = !on;
    makeNew.hidden = on;
    problem.textContent = "";
    nameBox.value = "";
    animateResize(pop, from);
  }

  head.addEventListener("click", () => panel.close());
  find.addEventListener("input", draw);
  list.addEventListener("change", (event) => {
    const box = (event.target as HTMLElement).closest<HTMLInputElement>("[data-keep]");
    if (box) setKept(box.dataset.keep!, stampId, box.checked);
    heading.textContent = "Add to";
    update();
  });
  // The arrow keys go from row to row.
  list.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const boxes = [...list.querySelectorAll<HTMLInputElement>("[data-keep]")];
    const next = boxes[boxes.indexOf(event.target as HTMLInputElement) + (event.key === "ArrowDown" ? 1 : -1)];
    event.preventDefault();
    event.stopPropagation();
    next?.focus();
  });
  makeNew.addEventListener("click", () => {
    naming(true);
    nameBox.focus();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const wrong = make(nameBox.value, stampId);
    if (wrong) {
      problem.textContent = wrong;
      return;
    }
    const added = places(stampId).find(({ tab }) => !order.includes(tab));
    // On top of the other collections, where it is seen.
    if (added) {
      order.splice(1, 0, added.tab);
      heading.textContent = `Added to ${added.name}`;
    }
    const from = pop.offsetHeight;
    find.value = "";
    draw();
    naming(false);
    animateResize(pop, from);
    list.scrollTop = 0;
    makeNew.focus({ preventScroll: true });
  });

  return {
    press(id) {
      if (panel.isOpen()) {
        panel.close();
        if (id === stampId) return;
      }
      stampId = id;
      openThen = openStamp();
      const isNew = !places(id).some(({ holds }) => holds);
      if (isNew) setKept("favorites", id, true);
      heading.textContent = isNew ? "Added to Favorites" : "Add to";
      const [favorites, ...others] = places(id);
      order = [favorites, ...others.filter(({ holds }) => holds), ...others.filter(({ holds }) => !holds)].map(({ tab }) => tab);
      find.value = "";
      form.hidden = true;
      makeNew.hidden = false;
      draw();
      panel.open();
      list.scrollTop = 0;
      list.querySelector<HTMLElement>("[data-keep]")?.focus({ preventScroll: true });
    },
    refresh() {
      if (!panel.isOpen()) return;
      if (openStamp() !== openThen) panel.close(false);
      else update();
    },
    close: () => panel.close(false),
  };
}
