import { icon } from "../icons/icons";
import { popOut } from "../viewer/popOut";
import type { TagCount } from "./tags";

/** Everything, Favorites or a collection. `picture` is the HTML of its picture. */
export type MenuPlace = { tab: string; label: string; count: number; unit: string; picture: string; attrs: string };
/** A tag, the ones on most builds with a picture. */
export type MenuTag = TagCount & { picture?: string; attrs?: string };

export type PlaceMenuOptions = {
  /** The name at the top of the gallery, or of the stamps panel. */
  button: () => HTMLButtonElement;
  places: () => MenuPlace[];
  /** The tags to offer for what is typed in the box: the common ones among the stamps shown while it is empty. */
  tags: (query: string) => MenuTag[];
  /** The tags chosen now, Favorites and collections among them. */
  tagsOn: () => string[];
  goTo: (tab: string) => void;
  toggleTag: (tag: string) => void;
};

export type PlaceMenu = { press: () => void; close: () => void };

const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
const number = (count: number) => count.toLocaleString("en-US");

/** What the button shows, and the top of the panel over it: the same, so the name stays put while the panel opens. */
export const placeNameHtml = (label: string, count: number | null = null) => `<span class="place-name">${esc(label)}${count === null ? "" : ` (${number(count)})`}</span>${icon("chevronDown", 16)}`;

/** Favorites, the collections and the tags with their pictures, in a panel that grows out of the name of the place. */
export function mountPlaceMenu({ button, places, tags, tagsOn, goTo, toggleTag }: PlaceMenuOptions): PlaceMenu {
  const pop = document.createElement("section");
  pop.className = "pop-out place-menu";
  pop.setAttribute("aria-label", "Tags, Favorites and collections");
  pop.innerHTML = `
    <button type="button" class="pop-head" aria-label="Close"></button>
    <input type="search" class="place-find" placeholder="Find a tag or collection" aria-label="Find a tag or collection" autocomplete="off">
    <div class="place-body">
      <div class="place-list" role="group" aria-label="Favorites and collections"></div>
      <div class="place-tags" role="group" aria-label="Tags"><h3>Tags</h3><div class="place-list"></div><div class="place-chips"></div></div>
      <p class="place-none" hidden>No tag or collection has that in its name.</p>
    </div>`;
  document.body.append(pop);
  const $ = <T extends HTMLElement>(selector: string) => pop.querySelector<T>(selector)!;
  const head = $<HTMLButtonElement>(".pop-head");
  const find = $<HTMLInputElement>(".place-find");
  const list = $(".place-list");
  const tagBox = $(".place-tags");

  const panel = popOut({
    button,
    pop,
    mayClose: () => true,
    round: "8px",
    place(rect) {
      const width = Math.min(620, window.innerWidth - 16);
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - 8 - width));
      pop.style.width = `${width}px`;
      pop.style.left = `${left}px`;
      pop.style.top = `${rect.top}px`;
      pop.style.maxHeight = `${window.innerHeight - 8 - rect.top}px`;
      head.style.height = `${rect.height - 1}px`;
      head.style.paddingLeft = `calc(${getComputedStyle(button()).paddingLeft} + ${rect.left - left}px)`;
    },
  });

  function draw(): void {
    const wanted = find.value.trim().toLowerCase();
    const on = tagsOn();
    const shown = places().filter(({ tab, label }) => (wanted ? tab && label.toLowerCase().includes(wanted) : true));
    list.innerHTML = shown
      .map(({ tab, label, count, unit, picture, attrs }) => `<button type="button" data-place="${esc(tab)}"${attrs}${tab ? ` aria-pressed="${on.includes(tab)}"` : ""}>${picture}<span>${esc(label)}<small>${number(count)} ${count === 1 ? unit : `${unit}s`}</small></span></button>`)
      .join("");
    const found = tags(wanted);
    const said = ({ tag, attrs = "" }: MenuTag) => `type="button" data-place-tag="${esc(tag)}"${attrs} aria-pressed="${on.includes(tag)}" title="Show stamps tagged ${esc(tag)}"`;
    const pictured = found.filter(({ picture }) => picture);
    tagBox.querySelector(".place-list")!.innerHTML = pictured
      .map((each) => `<button ${said(each)}>${each.picture}<span>${esc(each.tag)}<small>${number(each.count)} ${each.count === 1 ? "build" : "builds"}</small></span></button>`)
      .join("");
    tagBox.querySelector(".place-chips")!.innerHTML = found
      .filter(({ picture }) => !picture)
      .map((each) => `<button ${said(each)}>${esc(each.tag)}<small>${number(each.count)}</small></button>`)
      .join("");
    list.hidden = !shown.length;
    tagBox.hidden = !found.length;
    $(".place-none").hidden = shown.length + found.length > 0;
  }

  function choose(pressed: HTMLElement): void {
    const { place, placeTag } = pressed.dataset;
    if (placeTag !== undefined) toggleTag(placeTag);
    else goTo(place!);
    head.innerHTML = button().innerHTML;
    panel.close();
  }

  head.addEventListener("click", () => panel.close());
  find.addEventListener("input", draw);
  pop.addEventListener("click", (event) => {
    const pressed = (event.target as HTMLElement).closest<HTMLElement>("[data-place], [data-place-tag]");
    if (pressed) choose(pressed);
  });
  pop.addEventListener("keydown", (event) => {
    const choices = [...pop.querySelectorAll<HTMLElement>("[data-place], [data-place-tag]")];
    const at = choices.indexOf(document.activeElement as HTMLElement);
    if (at < 0) {
      if (event.target !== find || !choices.length) return;
      if (event.key === "Enter" && find.value.trim()) choose(choices[0]);
      else if (event.key === "ArrowDown") choices[0].focus();
      else return;
    } else if (event.key === "ArrowRight") choices[at + 1]?.focus();
    else if (event.key === "ArrowLeft") choices[at - 1]?.focus();
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") (nextRow(choices, at, event.key === "ArrowDown" ? 1 : -1) ?? (event.key === "ArrowUp" ? find : null))?.focus();
    else return;
    event.preventDefault();
  });

  /** The choice most nearly above or below, in the next row that has any. */
  function nextRow(choices: HTMLElement[], at: number, way: 1 | -1): HTMLElement | null {
    const from = choices[at].getBoundingClientRect();
    const beyond = choices.map((choice) => ({ choice, rect: choice.getBoundingClientRect() })).filter(({ rect }) => (rect.top - from.top) * way > 4);
    if (!beyond.length) return null;
    const row = way > 0 ? Math.min(...beyond.map(({ rect }) => rect.top)) : Math.max(...beyond.map(({ rect }) => rect.top));
    const middle = (rect: DOMRect) => Math.abs(rect.left + rect.width / 2 - from.left - from.width / 2);
    return beyond.filter(({ rect }) => Math.abs(rect.top - row) < 4).sort((a, b) => middle(a.rect) - middle(b.rect))[0].choice;
  }

  return {
    press() {
      if (panel.isOpen()) return panel.close();
      find.value = "";
      head.innerHTML = button().innerHTML;
      draw();
      panel.open();
      $(".place-body").scrollTop = 0;
      // On a phone that would bring up the keyboard, over what there is to see.
      if (!document.documentElement.hasAttribute("data-phone")) find.focus({ preventScroll: true });
    },
    close: () => panel.close(false),
  };
}
