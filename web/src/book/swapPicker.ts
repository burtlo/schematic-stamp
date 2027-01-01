import { icon } from "../icons/icons";
import { searchBlocks, shapeOf, type SwapBlock } from "../viewer/blockSwap";

/** One kind of block in the open stamp and what it is shown as. */
export type SwapItem = {
  id: string;
  name: string;
  count: number;
  family: string;
  solid: boolean;
  shown: { id: string; name: string };
  /** How many touch a piston and stay as built unless `heldToo`. */
  held: number;
  heldToo: boolean;
  twoCells: boolean;
  warnings: string[];
  /** The block shown here is also shown in other redstone stamps. */
  carries: boolean;
  /** What it is shown as on floors that have their own. */
  alsoShown?: string[];
};

export type SwapInfo = {
  stampId: string;
  sources: SwapItem[];
  blocks: SwapBlock[];
  recent: string[];
  /** False when only solid blocks can be offered until the block models are exported again. */
  complete: boolean;
};

export type SwapPickerOptions = {
  iconHtml: (blockId: string) => string;
  onPick: (from: string, to: string) => void;
  /** Swap the ones touching a piston too, or leave those as built. */
  onHeld: (from: string, held: boolean) => void;
  /** The name of the list the picker opened from, for its back button. */
  from: () => string;
};

export type SwapPicker = {
  update: (info: SwapInfo | null) => void;
  /** Choose what to show for a row of the lists, which may hold more than one of the build's own blocks; `own` is the one to start on. */
  open: (shownId: string, own?: string) => void;
  close: () => void;
};

const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

/** The build's own blocks behind a row: the ones shown as it, and its own if some are left as built. */
export function rowSources(sources: SwapItem[], shownId: string): SwapItem[] {
  return sources.filter((item) => item.shown.id === shownId || item.alsoShown?.includes(shownId) || (item.id === shownId && item.held > 0 && !item.heldToo));
}

/**
 * The screen that slides in over the right panel's lists (styled by the panel's "picking" class) to choose
 * what a block is shown as, with a button back to the list it came from.
 */
export function mountSwapPicker(screen: HTMLElement, panel: HTMLElement, options: SwapPickerOptions): SwapPicker {
  screen.innerHTML = `
      <div class="swap-head">
        <button type="button" class="swap-back" data-swap="back" title="Back (Esc)">${icon("chevronLeft", 16)}<span></span></button>
        <h3></h3>
      </div>
      <div class="swap-from" role="group" aria-label="Block to replace"></div>
      <div class="swap-now">
        <span class="swap-shown"></span>
        <button type="button" data-swap="reset" title="Show the block this was built with">As built</button>
      </div>
      <label class="swap-held"><input type="checkbox"> <span></span></label>
      <div class="swap-warning" role="status"></div>
      <p class="meta swap-note"></p>
      <input type="search" class="swap-search" placeholder="Find a block: cyan concrete, oak stairs…" aria-label="Find a block" autocomplete="off" spellcheck="false">
      <div class="swap-results"></div>`;
  const $ = <T extends HTMLElement>(selector: string) => screen.querySelector<T>(selector)!;
  const search = $<HTMLInputElement>(".swap-search");
  const results = $(".swap-results");
  const from = $(".swap-from");
  const heldRow = $(".swap-held");
  const heldBox = heldRow.querySelector("input")!;
  let isOpen = false;
  let info: SwapInfo | null = null;
  /** The build's own blocks being swapped, and the one picked among them. */
  let ids: string[] = [];
  let source = "";
  let every = false;
  let opener: HTMLElement | null = null;
  /** On a phone the panel scrolls with all that is under it; where it stood before the screen took its place. */
  let scrolled = 0;
  const onPhone = () => document.documentElement.hasAttribute("data-phone");
  const scroller = () => panel.closest<HTMLElement>("#hud-root");

  const items = () => (info?.sources ?? []).filter((item) => ids.includes(item.id));
  const picked = () => items().find((item) => item.id === source) ?? items()[0];

  const tile = (block: SwapBlock, item: SwapItem) => {
    const on = item.shown.id === block.id;
    return `<button type="button" class="swap-tile${on ? " on" : ""}" data-block-id="${esc(block.id)}" aria-pressed="${on}" title="${esc(block.name)}${item.id === block.id ? " (as built)" : ""}">${options.iconHtml(block.id)}<span>${esc(block.name)}</span></button>`;
  };

  function renderResults(): void {
    const item = picked();
    if (!info || !isOpen || !item) return;
    const query = search.value.trim();
    const alike = (block: SwapBlock) => (item.twoCells ? block.family === item.family : shapeOf(block.family) === shapeOf(item.family));
    const allowed = info.blocks.filter((block) => alike(block) || !(item.twoCells || block.twoCells));
    const found = searchBlocks(allowed, query);
    const same = found.filter(alike);
    const other = found.filter((block) => !alike(block));
    const byId = new Map(allowed.map((block) => [block.id, block]));
    const recent = query ? [] : [item.id, ...info.recent.filter((id) => id !== item.id)].flatMap((id) => byId.get(id) ?? []);
    const group = (title: string, blocks: SwapBlock[]) => (blocks.length ? `<h4>${title}</h4><div class="swap-grid">${blocks.map((block) => tile(block, item)).join("")}</div>` : "");
    const alikeTitle = item.solid ? "Solid blocks" : "Same shape";
    const showOther = query || every || same.length < 2;
    results.innerHTML =
      group(recent.length > 1 ? "As built and recent" : "As built", recent) +
      (found.length ? "" : `<p class="meta">No block matches “${esc(query)}”.</p>`) +
      (query || same.length > 1 ? group(alikeTitle, same) : "") +
      (showOther ? group("Other blocks", other) : other.length ? `<button type="button" class="swap-every" data-swap="every">Show ${other.length} other blocks</button>` : "");
  }

  function render(): void {
    const item = picked();
    if (!info || !item) {
      close();
      return;
    }
    if (!isOpen) return;
    const changed = item.shown.id !== item.id;
    $("h3").textContent = `Swap ${item.name}`;
    $(".swap-shown").innerHTML = `${options.iconHtml(item.shown.id)}<span class="swap-text"><small>${changed ? `Instead of ${esc(item.name)}` : "As built"}</small><b>${esc(item.shown.name)}</b></span>`;
    $('[data-swap="reset"]').hidden = !changed;
    heldRow.hidden = !changed || !item.held || item.held === item.count;
    heldRow.querySelector("span")!.textContent = `Also swap the ${item.held} touching a piston`;
    heldBox.checked = item.heldToo;
    $(".swap-warning").innerHTML = item.warnings.map((text) => `<p>${esc(text)}</p>`).join("");
    $(".swap-note").textContent = [
      item.carries && changed ? "Your other redstone stamps show this block too." : "",
      item.twoCells ? "It fills two spaces, so only its own kind can replace it." : "",
      info.complete ? "" : "Only solid blocks are on offer until you run npm run export-web-assets --prefix web.",
    ].filter(Boolean).join(" ");
    from.hidden = items().length < 2;
    from.innerHTML = `<span class="meta">Built as</span>${items()
      .map((other) => `<button type="button" data-from="${esc(other.id)}" aria-pressed="${other.id === item.id}" title="${esc(other.name)}: ${other.count} in this build">${options.iconHtml(other.id)}<span>${esc(other.name)}</span></button>`)
      .join("")}`;
    renderResults();
  }

  function open(shownId: string, own = ""): void {
    const rows = rowSources(info?.sources ?? [], shownId);
    if (!rows.length) return;
    ids = rows.map((item) => item.id);
    source = ids.includes(own) ? own : ids[0];
    every = false;
    if (!isOpen) {
      opener = document.activeElement as HTMLElement | null;
      scrolled = onPhone() ? scroller()?.scrollTop ?? 0 : 0;
    }
    isOpen = true;
    $(".swap-back span").textContent = options.from();
    panel.classList.add("picking");
    search.value = "";
    render();
    results.scrollTop = 0;
    // A phone's keyboard would cover the blocks to choose from, so it waits for a tap on the box.
    (onPhone() ? $(".swap-back") : search).focus({ preventScroll: true });
  }

  function close(): void {
    if (!isOpen) return;
    const focused = screen.contains(document.activeElement);
    isOpen = false;
    panel.classList.remove("picking");
    if (scrolled && onPhone()) scroller()!.scrollTop = scrolled;
    if (focused && opener?.isConnected) opener.focus({ preventScroll: true });
    else if (focused) (document.activeElement as HTMLElement).blur();
  }

  search.addEventListener("input", () => {
    renderResults();
    results.scrollTop = 0;
  });
  heldBox.addEventListener("change", () => {
    const item = picked();
    if (item) options.onHeld(item.id, heldBox.checked);
  });
  screen.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const item = picked();
    const block = target.closest<HTMLElement>("[data-block-id]")?.dataset.blockId;
    const replace = target.closest<HTMLElement>("[data-from]")?.dataset.from;
    const act = target.closest<HTMLElement>("[data-swap]")?.dataset.swap;
    if (block && item) options.onPick(item.id, block);
    else if (replace) {
      source = replace;
      render();
    } else if (act === "back") close();
    else if (act === "reset" && item) options.onPick(item.id, item.id);
    else if (act === "every") {
      every = true;
      renderResults();
    }
  });
  screen.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isOpen) {
      event.stopPropagation();
      close();
    }
    if (event.key === "Enter" && event.target === search && search.value.trim()) {
      event.preventDefault();
      const first = results.querySelector<HTMLElement>("[data-block-id]")?.dataset.blockId;
      const item = picked();
      if (first && item) options.onPick(item.id, first);
      // Out of the way, to see it in the build.
      if (onPhone()) search.blur();
    }
  });
  return {
    update(next) {
      if (next?.stampId !== info?.stampId) close();
      info = next;
      if (!isOpen) return;
      const top = results.scrollTop;
      const at = results.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.blockId : undefined;
      render();
      results.scrollTop = top;
      // The tiles were drawn again: keep the keyboard where it was.
      if (at) results.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(at)}"]`)?.focus({ preventScroll: true });
    },
    open,
    close,
  };
}
