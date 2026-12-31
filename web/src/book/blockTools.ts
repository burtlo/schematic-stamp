import { icon } from "../icons/icons";

/** The row over each list of a build's blocks (Visibility, Design and the List): pictures or a list, and a box that filters as you type. */

/** Long enough to skip the letters in between, short enough to feel at once. */
const TYPING_MS = 120;

/** `more` goes at the end of the row. */
export const blockToolsHtml = (more = "") => `<div class="block-tools">
  <span class="hud-layout" role="group" aria-label="Show blocks as">
    <button type="button" data-blocks-layout="gallery" title="Just the blocks" aria-label="Pictures">${icon("grid", 15)}<b>Pictures</b></button>
    <button type="button" data-blocks-layout="list" title="List with names and counts" aria-label="List">${icon("rows", 15)}<b>List</b></button>
  </span>
  <input type="search" class="block-filter" placeholder="Filter blocks" aria-label="Filter blocks" autocomplete="off" spellcheck="false">
  ${more}
</div>
<p class="meta block-none" role="status" hidden></p>`;

/** True when every word typed is somewhere in the text: "cop sta" finds Cut Copper Stairs. */
export function hasWords(text: string, query: string): boolean {
  const plain = (value: string) => value.toLowerCase().replaceAll("_", " ");
  const within = plain(text);
  return plain(query).split(/\s+/).every((word) => within.includes(word));
}

export type BlockFilter = {
  /** Filter the lists again, after either was drawn. */
  apply: () => void;
  clear: () => void;
};

/** One filter for all the lists, so it carries over from tab to tab. */
export function mountBlockFilter(root: HTMLElement, lists: string): BlockFilter {
  const boxes = () => root.querySelectorAll<HTMLInputElement>(".block-filter");
  let query = "";
  let timer = 0;

  function apply(): void {
    root.querySelectorAll<HTMLElement>(lists).forEach((list) => {
      let shown = 0;
      list.querySelectorAll<HTMLElement>(":scope > li").forEach((row) => {
        row.hidden = !hasWords(row.dataset.find ?? `${row.querySelector(".item-name")?.textContent} ${row.dataset.block ?? row.dataset.shown}`, query);
        if (!row.hidden) shown++;
      });
      const none = list.parentElement!.querySelector<HTMLElement>(".block-none")!;
      none.hidden = !query || shown > 0;
      none.textContent = none.hidden ? "" : `Nothing here matches “${query}”.`;
    });
  }

  function set(next: string): void {
    clearTimeout(timer);
    if (next === query) return;
    query = next;
    apply();
  }

  root.addEventListener("input", (event) => {
    const box = event.target as HTMLInputElement;
    if (!box.matches(".block-filter")) return;
    boxes().forEach((other) => other !== box && (other.value = box.value));
    clearTimeout(timer);
    const next = box.value.trim();
    if (next) timer = window.setTimeout(() => set(next), TYPING_MS);
    else set("");
  });

  return {
    apply,
    clear() {
      boxes().forEach((box) => (box.value = ""));
      set("");
    },
  };
}
