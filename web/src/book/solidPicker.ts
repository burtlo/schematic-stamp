import { icon } from "../icons/icons";
import { searchSolids, type SolidBlock } from "../viewer/solidSwap";

/** What the open stamp's solid blocks are and are shown as. */
export type SolidInfo = {
  stampName: string;
  /** Kinds that can be swapped, most used first; `shown` is the block drawn for it. */
  sources: { id: string; name: string; count: number; shown: SolidBlock }[];
  solids: SolidBlock[];
  recent: string[];
  warning: string;
};

export type SolidPickerOptions = {
  iconHtml: (blockId: string) => string;
  paint: (within: HTMLElement) => void;
  onPick: (from: string, to: string) => void;
  onReset: () => void;
  /** The name of the list the picker opened from, for its back button. */
  from: () => string;
  /** Saves what is shown as a new stamp; rejects with a message to show. */
  onSave: (name: string) => Promise<void>;
};

export type SolidPicker = { update: (info: SolidInfo | null) => void; toggle: () => void; close: () => void };

const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

/**
 * The "Solid block" line in the right panel's lists (`root`), and the picker it opens: a screen that slides
 * in over the lists (styled by the panel's "picking" class), with a button back to the list it came from.
 */
export function mountSolidPicker(root: HTMLElement, screen: HTMLElement, panel: HTMLElement, options: SolidPickerOptions): SolidPicker {
  root.innerHTML = `
    <div class="solid-bar">
      <button type="button" class="solid-current" title="Try another solid block in this build (X)"></button>
      <button type="button" class="solid-act" data-solid="reset" title="Show the blocks this was built with">As built</button>
      <button type="button" class="solid-act" data-solid="save" title="Keep this version as a stamp of its own">Save as new</button>
    </div>
    <p class="meta solid-warning" role="status" hidden></p>
    <form class="solid-save" hidden>
      <label for="hud-solid-name">Name for the new stamp</label>
      <input id="hud-solid-name" type="text" maxlength="120" required autocomplete="off">
      <span class="solid-save-actions"><button type="submit" class="primary">Save</button><button type="button" data-solid="cancel">Cancel</button></span>
      <p class="meta" role="status"></p>
    </form>
`;
  screen.innerHTML = `
      <div class="solid-head">
        <button type="button" class="solid-back" data-solid="back" title="Back (Esc)">${icon("chevronLeft", 16)}<span></span></button>
        <h3>Choose a solid block</h3>
      </div>
      <div class="solid-now">
        <span class="solid-shown"></span>
        <button type="button" class="solid-act" data-solid="reset" title="Show the blocks this was built with">As built</button>
        <button type="button" class="solid-act" data-solid="save" title="Keep this version as a stamp of its own">Save as new</button>
      </div>
      <p class="meta solid-warning" role="status" hidden></p>
      <div class="solid-from" role="group" aria-label="Block to replace"></div>
      <input type="search" class="solid-search" placeholder="Find a block: cyan concrete, quartz…" aria-label="Find a solid block" autocomplete="off" spellcheck="false">
      <div class="solid-results"></div>`;
  const $ = <T extends HTMLElement>(selector: string) => (root.querySelector<T>(selector) ?? screen.querySelector<T>(selector))!;
  const both = (selector: string) => [root, screen].flatMap((el) => [...el.querySelectorAll<HTMLElement>(selector)]);
  const current = $<HTMLButtonElement>(".solid-current");
  const search = $<HTMLInputElement>(".solid-search");
  const results = $(".solid-results");
  const from = $(".solid-from");
  const form = $<HTMLFormElement>(".solid-save");
  const nameBox = $<HTMLInputElement>("#hud-solid-name");
  const saveStatus = form.querySelector<HTMLElement>("[role=status]")!;
  let isOpen = false;
  let info: SolidInfo | null = null;
  let source = "";
  let busy = false;

  const picked = () => info?.sources.find((item) => item.id === source) ?? info?.sources[0];
  const swapped = () => (info?.sources ?? []).filter((item) => item.shown.id !== item.id);

  const tile = (block: SolidBlock) => {
    const item = picked();
    const on = item?.shown.id === block.id;
    const own = item?.id === block.id;
    return `<button type="button" class="solid-tile${on ? " on" : ""}" data-block-id="${esc(block.id)}" aria-pressed="${on}" title="${esc(block.name)}${own ? " (as built)" : ""}">${options.iconHtml(block.id)}<span>${esc(block.name)}</span></button>`;
  };

  function renderResults(): void {
    if (!info || !isOpen) return;
    const query = search.value.trim();
    const found = searchSolids(info.solids, query);
    const byId = new Map(info.solids.map((block) => [block.id, block]));
    const own = picked()?.id ?? "";
    const recent = query ? [] : [own, ...info.recent.filter((id) => id !== own)].flatMap((id) => byId.get(id) ?? []);
    const group = (title: string, blocks: SolidBlock[]) => (blocks.length ? `<h4>${title}</h4><div class="solid-grid">${blocks.map(tile).join("")}</div>` : "");
    results.innerHTML =
      group(info.recent.length ? "As built and recent" : "As built", recent) +
      (found.length ? group(query ? `${found.length} found` : "Every solid block", found) : `<p class="meta">No solid block matches “${esc(query)}”.</p>`);
    options.paint(results);
  }

  function render(): void {
    root.hidden = !info?.sources.length;
    if (root.hidden || !info) {
      close();
      return;
    }
    const main = info.sources[0];
    const changed = swapped();
    const head = changed[0] ?? main;
    const more = changed.length > 1 ? ` and ${changed.length - 1} more` : "";
    const line = `${options.iconHtml(head.shown.id)}<span class="solid-text"><small>${changed.length ? `Instead of ${esc(head.name)}` : "Solid block"}</small><b>${esc(head.shown.name)}${more}</b></span>`;
    current.innerHTML = `${line}<span class="caret" aria-hidden="true">${icon("chevronRight", 16)}</span>`;
    $(".solid-shown").innerHTML = line;
    both('[data-solid="reset"], [data-solid="save"]').forEach((btn) => (btn.hidden = !changed.length));
    if (!changed.length) form.hidden = true;
    for (const warning of both(".solid-warning")) {
      warning.textContent = info.warning;
      warning.hidden = !info.warning;
    }
    from.hidden = info.sources.length < 2;
    from.innerHTML = `<span class="meta">Replace</span>${info.sources
      .map((item) => `<button type="button" data-from="${esc(item.id)}" aria-pressed="${item.id === picked()?.id}" title="${esc(item.name)}: ${item.count} in this build">${options.iconHtml(item.id)}<span>${esc(item.name)}</span></button>`)
      .join("")}`;
    options.paint(root);
    options.paint(screen);
    renderResults();
  }

  function open(): void {
    if (root.hidden) return;
    if (panel.classList.contains("collapsed")) panel.querySelector<HTMLButtonElement>(".panel-fold")?.click();
    form.hidden = true;
    isOpen = true;
    $(".solid-back span").textContent = options.from();
    panel.classList.add("picking");
    search.value = "";
    renderResults();
    results.scrollTop = 0;
    search.focus({ preventScroll: true });
  }

  function close(): void {
    if (!isOpen) return;
    const focused = screen.contains(document.activeElement);
    isOpen = false;
    panel.classList.remove("picking");
    if (focused) current.focus({ preventScroll: true });
    root.scrollIntoView({ block: "nearest" });
  }

  const toggle = () => (isOpen ? close() : open());

  function openSave(): void {
    close();
    form.hidden = !form.hidden;
    if (form.hidden || !info) return;
    saveStatus.textContent = "";
    nameBox.value = `${info.stampName} (${[...new Set(swapped().map((item) => item.shown.name))].join(", ")})`.slice(0, 120);
    nameBox.focus();
    nameBox.select();
  }

  current.addEventListener("click", open);
  search.addEventListener("input", () => {
    renderResults();
    results.scrollTop = 0;
  });
  const onClick = (event: MouseEvent) => {
    const target = event.target as HTMLElement;
    const block = target.closest<HTMLElement>("[data-block-id]")?.dataset.blockId;
    const replace = target.closest<HTMLElement>("[data-from]")?.dataset.from;
    const act = target.closest<HTMLElement>("[data-solid]")?.dataset.solid;
    if (block && picked()) {
      options.onPick(picked()!.id, block);
      // The tiles were drawn again: keep the keyboard where it was.
      results.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(block)}"]`)?.focus({ preventScroll: true });
    } else if (replace) {
      source = replace;
      render();
      search.focus({ preventScroll: true });
    } else if (act === "back") close();
    else if (act === "reset") options.onReset();
    else if (act === "save") openSave();
    else if (act === "cancel") form.hidden = true;
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape" && (isOpen || !form.hidden)) {
      event.stopPropagation();
      if (isOpen) close();
      else if (!busy) form.hidden = true;
    }
    if (event.key === "Enter" && event.target === search && search.value.trim()) {
      event.preventDefault();
      const first = results.querySelector<HTMLElement>("[data-block-id]")?.dataset.blockId;
      if (first && picked()) options.onPick(picked()!.id, first);
    }
  };
  for (const el of [root, screen]) {
    el.addEventListener("click", onClick);
    el.addEventListener("keydown", onKey);
  }
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    form.classList.add("busy");
    saveStatus.textContent = "Saving and drawing its pictures…";
    try {
      await options.onSave(nameBox.value.trim());
    } catch (error) {
      saveStatus.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
      form.classList.remove("busy");
    }
  });

  return {
    update(next) {
      if (next?.stampName !== info?.stampName) {
        source = "";
        form.hidden = true;
      }
      info = next;
      render();
    },
    toggle,
    close,
  };
}
